'use strict';
(() => {
  const el=id=>document.getElementById(id), canvas=el('game'), c=canvas.getContext('2d',{alpha:false});
  const arena=el('arena'), touch=el('touch'), stick=el('stick'), knob=el('knob'), dashButton=el('dash');
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const coarse=matchMedia('(any-pointer: coarse)');
  const ground=new Image(), hunterSheet=new Image(), enemySheet=new Image();
  const atlas={hunter:[hunterSheet,0,40],shade:[enemySheet,0,52],runner:[enemySheet,1,52],tank:[enemySheet,2,52],boss:[enemySheet,3,52]};
  const MAP_W=720, MAP_H=405, TAU=Math.PI*2, margin=15, dashDelay=2.2;
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), d2=(x,y)=>x*x+y*y;
  const timeCode=t=>[Math.floor(t/60),Math.floor(t%60)].map(n=>String(n).padStart(2,'0')).join(':');
  const enemies={
    shade:{hp:28,v:31,r:7,d:10}, runner:{hp:21,v:45,r:6,d:11},
    tank:{hp:95,v:20,r:10,d:17}, boss:{hp:920,v:32,r:15,d:22}
  };
  const perks=[
    ['power','กระสุนอาคม','ความเสียหาย +35%',s=>s.power*=1.35],
    ['haste','มือไว','ยิงถี่ขึ้น 20%',s=>s.rate=Math.max(.12,s.rate*.8)],
    ['multi','ศรแยกเงา','ยิงเพิ่มอีกหนึ่งนัด',s=>s.multi++],
    ['magnet','ตะเกียงแม่เหล็ก','ระยะเก็บคริสตัลเพิ่ม 55%',s=>s.magnet*=1.55],
    ['heal','ไฟอุ่น','ฟื้น 35 HP และเพิ่ม HP สูงสุด 15',s=>{s.max+=15;s.hp=Math.min(s.max,s.hp+35);}],
    ['orbit','เปลวสุริยัน','เปลวไฟเผาศัตรูใกล้ตัว',s=>s.orbit++],
    ['stride','เงาไว','เดินเร็วขึ้น 12% และพุ่งถี่ขึ้น',s=>{s.speed*=1.12;s.dashRate=Math.max(1,s.dashRate*.85);}]
  ];
  const caches=[[224,149],[466,124],[430,299]];
  const waves=[
    [0,'ความเงียบก่อนค่ำ'],[40,'ฝูงเงาตื่นแล้ว'],[85,'คืนไร้จันทร์'],[130,'ก่อนแสงแรก'],[180,'ศึกผู้กลืนแสง']
  ];
  function fresh(){
    return {mode:'ready',x:360,y:205,fx:1,fy:0,face:1,time:0,hp:100,max:100,kills:0,
      xp:0,level:1,need:5,power:18,rate:.38,multi:1,speed:83,magnet:34,orbit:0,
      cool:0,inv:0,dash:0,dashRate:dashDelay,burst:0,trail:0,spawn:.2,wave:0,
      boss:null,fire:0,echoes:[],caches:caches.map(([x,y])=>({x,y,used:false})),enemies:[],shots:[],gems:[],particles:[],step:0,hit:0,notice:0};
  }
  let s=fresh(), keys=new Set(), pointer=null, originX=0,originY=0, joyX=0,joyY=0,W=448,H=255,last=0,raf=0,dirty=true,hudAt=0,best=0;
  try{best=Math.max(0,Number(localStorage.getItem('nightfall-best'))||0);}catch{}
  el('best').textContent=timeCode(best);
  const setText=(id,v)=>{const node=el(id);v=String(v);if(node.textContent!==v)node.textContent=v;};
  const bar=(id,p)=>{el(id).style.width=clamp(p*100,0,100).toFixed(1)+'%';};
  function hud(){
    setText('time',timeCode(s.time));setText('kills',String(s.kills).padStart(2,'0'));
    setText('hp',Math.ceil(s.hp)+' / '+s.max);bar('hpbar',s.hp/s.max);
    setText('level','LV '+String(s.level).padStart(2,'0'));bar('xpbar',s.xp/s.need);
    setText('phase',waves[s.wave][1]);setText('dashStatus',s.dash>0?s.dash.toFixed(1)+' วิ':'พุ่งพร้อม');
    el('boss').hidden=!s.boss||s.boss.hp<=0;if(s.boss)bar('bossbar',s.boss.hp/s.boss.max);
    dashButton.disabled=s.dash>0;el('pause').disabled=!['playing','paused'].includes(s.mode);
  }
  function resize(){
    const rect=canvas.getBoundingClientRect(), unit=clamp(rect.height/258,1.1,2.15);
    W=Math.min(MAP_W,Math.max(150,Math.round(rect.width/unit)));
    H=Math.min(MAP_H,Math.max(135,Math.round(W*rect.height/Math.max(1,rect.width))));
    canvas.width=W;canvas.height=H;c.imageSmoothingEnabled=false;
    invalidate();
  }
  function resetSteer(){
    const active=pointer;pointer=null;joyX=joyY=0;knob.style.transform='';
    stick.style.left='';stick.style.top='';stick.style.bottom='';
    if(active!==null&&arena.hasPointerCapture(active))arena.releasePointerCapture(active);
  }
  function letGo(){keys.clear();resetSteer();}
  function show(title,detail,label,actions){
    letGo();arena.classList.remove('running');touch.hidden=true;el('overlay').hidden=false;
    const dialog=el('dialog');dialog.replaceChildren();
    for(const [tag,text,cls] of [['p',label,'kicker'],['h2',title,''],['p',detail,'']]){
      if(!text)continue;
      const n=document.createElement(tag);n.textContent=text;n.className=cls;if(tag==='h2')n.id='dialog-title';dialog.append(n);
    }
    const group=document.createElement('div');if(actions.length>1)group.className='choices';dialog.append(group);
    for(const [title,fn,desc] of actions){
      const b=document.createElement('button');b.type='button';b.className=desc?'':'primary';
      if(desc){const h=document.createElement('strong'),p=document.createElement('small');h.textContent=title;p.textContent=desc;b.append(h,p);}
      else b.textContent=title;
      b.addEventListener('click',fn);group.append(b);
    }
    group.firstElementChild?.focus({preventScroll:true});
    hud();invalidate();
  }
  function resume(){
    letGo();s.mode='playing';arena.classList.add('running');last=0;el('overlay').hidden=true;touch.hidden=!coarse.matches;
    canvas.focus({preventScroll:true});hud();invalidate();
  }
  function start(){s=fresh();resume();}
  function pause(){
    if(s.mode==='paused'){resume();return;}
    if(s.mode!=='playing')return;
    s.mode='paused';show('พักใต้ตะเกียง','เวลาหยุดอยู่ที่ '+timeCode(s.time),'พักเกม',[['กลับไปล่า',resume]]);
  }
  function finish(win){
    s.mode=win?'won':'dead';
    if(s.time>best){
      best=s.time;try{localStorage.setItem('nightfall-best',String(best));}catch{}
      el('best').textContent=timeCode(best);
    }
    show(win?'ในที่สุดก็รุ่งเช้า':'ราตรีกลืนตะเกียง',timeCode(s.time)+' · กำจัด '+s.kills+' ตัว · เลเวล '+s.level,
      win?'ชนะ':'จบรอบ',[['ออกล่าอีกครั้ง',start]]);
  }
  function levelUp(){
    if(s.xp<s.need){resume();return;}
    s.xp-=s.need;s.need=Math.ceil(s.need*1.19);s.level++;s.mode='upgrade';
    const pool=perks.filter(p=>p[0]!=='multi'||s.multi<5);
    for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]];}
    show('เลือกพลังของตะเกียง','เลือกหนึ่งอย่างก่อนกลับเข้าสนาม','LEVEL '+s.level,
      pool.slice(0,3).map(([,title,desc,apply])=>[title,()=>{apply(s);levelUp();},desc]));
  }
  function input(){
    const held=(...v)=>v.some(k=>keys.has(k))?1:0;
    return [joyX+held('d','arrowright')-held('a','arrowleft'),joyY+held('s','arrowdown')-held('w','arrowup')];
  }
  function dash(){
    if(s.mode!=='playing'||s.dash>0)return;
    const [x,y]=input(), len=Math.hypot(x,y);
    if(len>.08){s.fx=x/len;s.fy=y/len;}
    s.dash=s.dashRate;s.burst=.21;s.inv=Math.max(s.inv,.28);s.trail=0;hud();
  }
  function spawn(kind){
    let x,y;
    // Try several off-screen positions. At map edges, favor distance over clipping.
    const view=camera();
    let best=-Infinity;
    for(let i=0;i<12;i++){
      const a=Math.random()*TAU,reach=Math.max(88,Math.min(210,Math.hypot(W,H)*.44));
      const px=clamp(s.x+Math.cos(a)*reach,margin,MAP_W-margin);
      const py=clamp(s.y+Math.sin(a)*reach,margin,MAP_H-margin);
      const outside=px<view.x||px>view.x+W||py<view.y||py>view.y+H;
      const score=d2(px-s.x,py-s.y)+(outside?35000:0);
      if(score>best){best=score;x=px;y=py;}
    }
    const base=enemies[kind], max=Math.round(base.hp*(kind==='boss'?1:1+s.time/285));
    const e={kind,x,y,hp:max,max,v:base.v,r:base.r,d:base.d,hit:0,orb:0,
      born:.64,offset:Math.random()*7,face:1,cycle:3,cast:0,ring:0};
    s.enemies.push(e);if(kind==='boss')s.boss=e;
  }
  function fx(x,y,color,n,speed=40){
    if(reduce.matches)return;
    while(n--&&s.particles.length<155){
      const a=Math.random()*TAU, v=Math.random()*speed;
      s.particles.push({x,y,xv:Math.cos(a)*v,yv:Math.sin(a)*v,life:.23+Math.random()*.24,color});
    }
  }
  function hit(e,damage){
    if(e.hp<=0)return;
    e.hp-=damage;e.hit=.1;
    if(e.hp>0){fx(e.x,e.y,'#f9c581',2);return;}
    s.kills++;fx(e.x,e.y,e.kind==='boss'?'#e98268':'#8acfb7',e.kind==='boss'?32:8,80);
    if(e.kind!=='boss'&&s.gems.length<240)s.gems.push({x:e.x,y:e.y,n:e.kind==='tank'?4:1,phase:Math.random()*TAU});
  }
  function harm(d){
    if(s.inv>0)return;
    s.hp=Math.max(0,s.hp-d);s.inv=.85;s.hit=.2;fx(s.x,s.y,'#ef8978',13,70);
  }
  function bossAI(e,dt){
    e.cycle-=dt;
    if(e.cast>0){
      e.cast=Math.max(0,e.cast-dt);
      if(e.cast===0){
        e.ring=.38;
        const r=e.hp<e.max*.5?82:65;
        if(d2(s.x-e.x,s.y-e.y)<r*r)harm(24);
        fx(e.x,e.y,'#ec9a74',24,130);
      }
      return false;
    }
    if(e.ring>0){e.ring=Math.max(0,e.ring-dt);return false;}
    if(e.cycle<=0&&d2(s.x-e.x,s.y-e.y)<105*105){
      e.cast=.9;e.cycle=e.hp<e.max*.5?3:4.5;
      return false;
    }
    return true;
  }
  function tick(dt){
    s.time+=dt;s.inv=Math.max(0,s.inv-dt);s.dash=Math.max(0,s.dash-dt);
    s.hit=Math.max(0,s.hit-dt);s.notice=Math.max(0,s.notice-dt);s.fire=Math.max(0,s.fire-dt);
    for(const ghost of s.echoes)ghost.life-=dt;
    s.echoes=s.echoes.filter(e=>e.life>0);
    const [dx,dy]=input(), len=Math.hypot(dx,dy);
    if(s.burst>0){
      s.burst=Math.max(0,s.burst-dt);
      s.x+=s.fx*255*dt;s.y+=s.fy*255*dt;s.trail-=dt;
      if(s.trail<=0){
        fx(s.x,s.y,'#a8eac3',3,25);
        if(!reduce.matches)s.echoes.push({x:s.x,y:s.y,face:s.face,life:.17});
        s.trail=.048;
      }
    }else if(len>.08){
      s.fx=dx/len;s.fy=dy/len;s.x+=s.fx*s.speed*dt;s.y+=s.fy*s.speed*dt;
    }
    if(Math.abs(s.fx)>.13)s.face=Math.sign(s.fx);
    if(len>.08||s.burst>0)s.step+=dt;else s.step=0;
    s.x=clamp(s.x,margin,MAP_W-margin);s.y=clamp(s.y,margin,MAP_H-margin);
    for(const cache of s.caches){
      if(!cache.used&&s.hp<s.max&&d2(s.x-cache.x,s.y-cache.y)<15**2){
        cache.used=true;s.hp=Math.min(s.max,s.hp+20);fx(cache.x,cache.y,'#a3df9d',14,48);
      }
    }
    if(s.wave+1<waves.length&&s.time>=waves[s.wave+1][0]){
      s.wave++;s.notice=2.8;if(s.wave===4)spawn('boss');
    }
    s.spawn-=dt;
    if(s.spawn<=0){
      const count=s.wave===4?1:1+s.wave;
      for(let i=0;i<count&&s.enemies.length<94;i++){
        const r=Math.random();spawn(s.wave>=2&&r>.83?'tank':s.wave>=1&&r<.33?'runner':'shade');
      }
      s.spawn=s.wave===4?1.75:1.08-s.wave*.13;
    }
    s.cool-=dt;
    if(s.cool<=0){
      let target=null, dist=145*145;
      for(const e of s.enemies){const dd=d2(e.x-s.x,e.y-s.y);if(e.hp>0&&e.born<=0&&dd<dist){target=e;dist=dd;}}
      if(target){
        const angle=Math.atan2(target.y-s.y,target.x-s.x);
        for(let i=0;i<s.multi&&s.shots.length<95;i++){
          const a=angle+(i-(s.multi-1)/2)*.15;
          s.shots.push({x:s.x,y:s.y,xv:Math.cos(a)*245,yv:Math.sin(a)*245,life:.74});
        }
        fx(s.x+Math.cos(angle)*7,s.y+Math.sin(angle)*7,'#f5b674',3);
        s.cool=s.rate;s.fire=.145;
      }
    }
    for(let i=0;i<s.enemies.length;i++){
      const e=s.enemies[i];
      if(e.hp<=0)continue;
      e.born=Math.max(0,e.born-dt);if(e.born>0)continue;
      e.hit=Math.max(0,e.hit-dt);e.orb=Math.max(0,e.orb-dt);
      const x=s.x-e.x,y=s.y-e.y,d=Math.hypot(x,y);
      if(Math.abs(x)>2)e.face=x>0?1:-1;
      const moves=e.kind!=='boss'||bossAI(e,dt);
      if(d>.1&&moves){
        const move=Math.min(d,e.v*dt);
        e.x+=x/d*move;e.y+=y/d*move;
        // Light separation from the previous neighbor; avoids a solid stack at low cost.
        const p=s.enemies[i-1];
        if(p&&p.hp>0&&p.born===0){
          const ox=e.x-p.x,oy=e.y-p.y,rr=d2(ox,oy);
          if(rr>0&&rr<61){const n=10*dt/Math.sqrt(rr);e.x+=ox*n;e.y+=oy*n;}
        }
      }
      if(s.orbit&&e.orb===0&&d<31+e.r){hit(e,8+s.orbit*7);e.orb=.48;}
      if(e.hp>0&&d<e.r+5)harm(e.d);
    }
    for(const b of s.shots){
      b.x+=b.xv*dt;b.y+=b.yv*dt;b.life-=dt;
      if(b.life<=0)continue;
      for(const e of s.enemies){
        if(e.hp>0&&e.born<=0&&d2(e.x-b.x,e.y-b.y)<(e.r+2)**2){hit(e,s.power);b.life=0;break;}
      }
    }
    s.shots=s.shots.filter(b=>b.life>0);
    s.enemies=s.enemies.filter(e=>e.hp>0);
    for(const g of s.gems){
      const x=s.x-g.x,y=s.y-g.y,dd=d2(x,y);
      if(dd<100){s.xp+=g.n;g.n=0;fx(g.x,g.y,'#9be5cf',3);}
      else if(dd<s.magnet*s.magnet){const n=Math.min(1,158*dt/Math.sqrt(dd));g.x+=x*n;g.y+=y*n;}
    }
    s.gems=s.gems.filter(g=>g.n);
    for(const p of s.particles){p.life-=dt;p.x+=p.xv*dt;p.y+=p.yv*dt;}
    s.particles=s.particles.filter(p=>p.life>0);
    if(s.hp<=0)finish(false);else if(s.boss&&s.boss.hp<=0)finish(true);
    else if(s.xp>=s.need)levelUp();
  }
  function camera(){return{x:Math.round(clamp(s.x-W/2,0,MAP_W-W)),y:Math.round(clamp(s.y-H/2,0,MAP_H-H))};}
  function pixel(x,y,w,h,color){c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),w,h);}
  function ring(x,y,r,color,width=1){
    c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.arc(x,y,r,0,TAU);c.stroke();
  }
  function actor(name,x,y,face,frame,rowOverride=-1,opacity=1){
    const [img,row,cell]=atlas[name];
    if(!img.naturalWidth)return;
    const px=name==='boss'?55:name==='hunter'?35:name==='tank'?35:name==='runner'?32:29;
    if(opacity===1)pixel(x-px/3,y-1,Math.round(px*.6),3,'#080f1299');
    c.save();c.translate(Math.round(x),Math.round(y));c.scale(face,1);
    c.globalAlpha=opacity;
    c.drawImage(img,frame*cell,(rowOverride<0?row:rowOverride)*cell,cell,cell,-Math.floor(px/2),-px+4,px,px);
    c.restore();
  }
  function pose(e){
    if(e.kind==='hunter'){
      if(s.burst>0)return [Math.min(2,Math.floor((.21-s.burst)*15)),2];
      if(s.fire>0)return [Math.min(3,Math.floor((.145-s.fire)*28)),3];
      if(s.step>0)return [Math.floor(s.step*13)%4,1];
      return [Math.floor(s.time*4)%4,0];
    }
    if(e.kind==='boss'){
      if(e.ring>0)return [3,-1];
      if(e.cast>0)return [e.cast>.45?1:2,-1];
      return [0,-1];
    }
    return [Math.floor(s.time*(e.kind==='runner'?14:9)+e.offset)%4,-1];
  }
  function draw(){
    const view=camera();
    c.globalAlpha=1;
    if(s.mode==='ready'&&ground.naturalWidth){
      const scale=Math.max(W/MAP_W,H/MAP_H);
      c.drawImage(ground,Math.round((W-MAP_W*scale)/2),Math.round((H-MAP_H*scale)/2),Math.round(MAP_W*scale),Math.round(MAP_H*scale));
      return;
    }
    c.fillStyle='#122227';c.fillRect(0,0,W,H);
    c.save();c.translate(-view.x,-view.y);
    if(ground.naturalWidth)c.drawImage(ground,0,0,MAP_W,MAP_H);
    else for(let i=0;i<95;i++)pixel(i*73%MAP_W,i*31%MAP_H,4,2,'#2c3c3b');
    for(const cache of s.caches){
      const {x,y,used}=cache;
      pixel(x-11,y+4,22,3,'#10171a');pixel(x-6,y-2,12,7,'#46564f');
      pixel(x-4,y-5,8,7,'#5a7162');pixel(x-5,y+2,10,1,'#819183');
      if(!used){
        const spark=!reduce.matches&&Math.floor(s.time*9)%3;
        pixel(x-5,y-10,10,7,'#609c765e');
        pixel(x-2,y-10-spark,4,8,'#77d395');pixel(x-1,y-8-spark,2,5,'#d8f2ad');
        if(d2(s.x-x,s.y-y)<45**2){
          c.font='bold 9px system-ui';c.textAlign='center';c.fillStyle='#e1efd3';
          c.fillText(s.hp<s.max?'ฟื้น 20 HP':'ไฟอุ่น',x,y-16);
        }
      }
    }
    for(const g of s.gems){
      const pulse=(reduce.matches?0:Math.sin(s.time*5+g.phase)*1.3);
      pixel(g.x-1,g.y-4+pulse,2,7,'#94e9ca');pixel(g.x-2,g.y-2+pulse,4,3,'#63cba8');pixel(g.x,g.y-3+pulse,1,2,'#e8f8d6');
    }
    for(const e of s.enemies){
      if(e.kind==='boss'&&(e.cast||e.ring)){
        const r=e.hp<e.max*.5?82:65;
        ring(e.x,e.y,r,e.cast?'#f7a076':'#ffddac',e.cast?2:3);
        if(e.cast)ring(e.x,e.y,Math.max(2,r*(1-e.cast/.9)),'#ed805d9c');
      }
      if(e.born){ring(e.x,e.y,e.r+3,'#efad7f80');pixel(e.x-2,e.y-1,4,2,'#d89672');}
    }
    // Y ordering preserves the depth of the overlaid ghost and hunter sprites.
    const queue=s.enemies.filter(e=>!e.born&&e.x>=view.x-36&&e.x<=view.x+W+36&&e.y>=view.y-30&&e.y<=view.y+H+50);
    queue.push({kind:'hunter',x:s.x,y:s.y,face:s.face,offset:0,hit:s.inv>0&&Math.floor(s.time*19)%2===0});
    queue.sort((a,b)=>a.y-b.y);
    for(const f of s.echoes)actor('hunter',f.x,f.y,f.face,1,2,f.life*1.9);
    for(const e of queue){
      const [frame,row]=pose(e);
      actor(e.kind,e.x,e.y,e.face,reduce.matches&&e.kind!=='boss'?0:frame,row,e.hit?.65:1);
    }
    for(const b of s.shots){
      pixel(b.x-b.xv*.018-1,b.y-b.yv*.018-1,3,3,'#c88b62');
      pixel(b.x-2,b.y-2,4,4,'#ffcc82');pixel(b.x-1,b.y-1,2,2,'#ffefc8');
    }
    for(let i=0;i<Math.min(s.orbit+1,7)&&s.orbit;i++){
      const a=s.time*2+i*TAU/Math.min(s.orbit+1,7);
      pixel(s.x+Math.cos(a)*31-2,s.y+Math.sin(a)*31-2,5,5,'#f0a566');
    }
    for(const p of s.particles){c.globalAlpha=Math.min(1,p.life/.2);pixel(p.x,p.y,2,2,p.color);}
    c.restore();
    if(s.hit&&!reduce.matches){c.fillStyle='#d4514f38';c.fillRect(0,0,W,H);}
    if(s.notice&&s.mode==='playing'){
      c.font='bold 13px system-ui,sans-serif';c.textAlign='center';
      pixel(W/2-82,27,164,23,'#101a1fe8');c.fillStyle='#ffcd93';c.fillText(waves[s.wave][1],W/2,43);
    }
  }
  function invalidate(){dirty=true;if(!raf)raf=requestAnimationFrame(frame);}
  function frame(t){
    raf=0;
    if(s.mode==='playing'){
      const dt=last?Math.min((t-last)/1000,.04):0;last=t;
      tick(dt);dirty=true;
      if(t>=hudAt){hud();hudAt=t+85;}
    }
    if(dirty){draw();dirty=false;}
    if(s.mode==='playing'&&!raf)raf=requestAnimationFrame(frame);
  }
  const controls=new Set(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' ','p']);
  addEventListener('keydown',e=>{
    const key=e.key.toLowerCase();if(!controls.has(key)||e.altKey||e.ctrlKey||e.metaKey)return;
    if(key==='p'&&!e.repeat){if(s.mode==='playing'||s.mode==='paused')e.preventDefault();pause();return;}
    if(s.mode!=='playing')return;
    e.preventDefault();keys.add(key);if(key===' '&&!e.repeat)dash();
  });
  addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
  el('pause').addEventListener('click',pause);
  dashButton.addEventListener('pointerdown',e=>{e.preventDefault();dash();});
  dashButton.addEventListener('click',e=>{if(e.detail===0)dash();});
  function steer(e){
    const x=e.clientX-originX,y=e.clientY-originY;
    const reach=30,n=Math.max(reach,Math.hypot(x,y));
    joyX=x/n;joyY=y/n;knob.style.transform='translate('+joyX*reach+'px,'+joyY*reach+'px)';
  }
  arena.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'||e.target===dashButton||pointer!==null||s.mode!=='playing')return;
    if(e.target!==canvas&&!stick.contains(e.target))return;
    e.preventDefault();pointer=e.pointerId;arena.setPointerCapture(pointer);
    if(stick.contains(e.target)){
      const r=stick.getBoundingClientRect();originX=r.left+r.width/2;originY=r.top+r.height/2;steer(e);
    }else{
      originX=e.clientX;originY=e.clientY;
      const r=arena.getBoundingClientRect(),rad=stick.offsetWidth/2;
      stick.style.left=clamp(originX-r.left-rad,0,r.width-2*rad)+'px';
      stick.style.top=clamp(originY-r.top-rad,0,r.height-2*rad)+'px';
      stick.style.bottom='auto';steer(e);
    }
  });
  arena.addEventListener('pointermove',e=>{if(e.pointerId===pointer)steer(e);});
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    arena.addEventListener(type,e=>{if(e.pointerId===pointer)resetSteer();});
  }
  addEventListener('blur',()=>{if(s.mode==='playing')pause();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&s.mode==='playing')pause();});
  coarse.addEventListener('change',()=>{touch.hidden=!coarse.matches||s.mode!=='playing';});
  new ResizeObserver(resize).observe(arena);
  ground.onload=hunterSheet.onload=enemySheet.onload=invalidate;
  ground.src='./hollow.webp';hunterSheet.src='./hunter-atlas.webp';enemySheet.src='./enemies-atlas.webp';
  show('รอดให้ถึงรุ่งเช้า','เก็บคริสตัลเพื่ออัปเกรด เอาตัวรอด 3 นาทีแล้วโค่นผู้กลืนแสง','',[['เริ่มการล่า',start]]);
})();
