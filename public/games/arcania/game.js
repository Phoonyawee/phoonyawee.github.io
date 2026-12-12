/* Shards of Arcania — dependency-free game rules and browser interface. */
const Arcania = (() => {
  const heroes = [
    {name:'ไคเอล',role:'อัศวินไร้รุ่งอรุณ',type:'steel',color:'#a8bac5',skill:'สุริยันสะท้อน',cost:4},
    {name:'ลูเมีย',role:'ผู้ทอเวทคริสตัล',type:'ice',color:'#b9a5dc',skill:'หอกเหมันต์',cost:5},
    {name:'เรน',role:'พรานแห่งป่าราตรี',type:'arrow',color:'#8db99d',skill:'ศรเจาะเงา',cost:4}
  ];
  const foes = {
    wisp:{name:'วิญญาณหลงแสง',hp:60,atk:11,weak:'ice',armor:2,xp:20,color:'#9ed9c6'},
    wolf:{name:'หมาป่าเงา',hp:82,atk:14,weak:'arrow',armor:2,xp:26,color:'#a9b6ce'},
    golem:{name:'ผู้พิทักษ์แก้ว',hp:110,atk:17,weak:'steel',armor:2,xp:34,color:'#c6b6dd'},
    boss:{name:'อสูรกวางราตรี',hp:420,atk:24,weak:'ice',armor:3,xp:100,color:'#c5a681'}
  };
  const maxHP=(i,l)=>[130,88,104][i]+(l-1)*22;
  const maxMP=(i,l)=>[16,25,19][i]+(l-1)*3;
  const threshold=l=>l*50;
  function fresh(){return {version:1,stage:0,level:1,xp:0,party:heroes.map((_,i)=>({hp:maxHP(i,1),mp:maxMP(i,1),guard:false})),potions:4,combo:0,battle:null,ending:null,log:['คุณทั้งสามเดินทางมาถึงหมู่บ้านโคมดาว ก่อนเส้นทางสู่ป่าราตรีจะเปิดออก']};}
  function note(s,t){s.log.unshift(t);s.log=s.log.slice(0,25);}
  function rest(s){if(s.battle)return; s.party.forEach((h,i)=>{h.hp=maxHP(i,s.level);h.mp=maxMP(i,s.level);h.guard=false;});s.potions=Math.max(4,s.potions);note(s,'พักที่หมู่บ้าน ทุกคนฟื้นพลังเต็มแล้ว');}
  function start(s){if(s.battle||s.stage>=5)return;const groups=[['wisp','wolf'],['wolf','wolf'],['golem','wisp'],['golem','wolf'],['boss']];s.battle={enemies:groups[s.stage].map(k=>({...foes[k],kind:k,max:foes[k].hp,stun:false})),actor:s.party.findIndex(h=>h.hp>0),round:1};note(s,`เข้าสู่การต่อสู้ครั้งที่ ${s.stage+1}`);}
  function award(s,n){s.xp+=n;while(s.level<5&&s.xp>=threshold(s.level)){s.xp-=threshold(s.level);s.level++;s.party.forEach((h,i)=>{h.hp=maxHP(i,s.level);h.mp=maxMP(i,s.level);});note(s,`เลเวล ${s.level}! ทุกคนฟื้นพลังเต็มและค่าสถานะเพิ่มขึ้น`);}if(s.level===5)s.xp=0;}
  function finish(s){const b=s.battle;if(b.enemies.every(e=>e.hp===0)){const xp=b.enemies.reduce((a,e)=>a+e.xp,0);s.stage++;s.battle=null;s.party.forEach(h=>h.guard=false);award(s,xp);s.potions=Math.min(6,s.potions+1);note(s,`ชนะการต่อสู้ • ได้รับ ${xp} EXP และยา 1 ขวด`);return true;}return false;}
  // Preview and resolution share one calculation so the displayed hit is exact.
  function strike(s,e,kind){
    const i=s.battle.actor;
    const type=kind==='skill'?heroes[i].type:i===2?'arrow':'steel';
    const weak=kind!=='combo'&&e.weak===type;
    let damage=kind==='combo'?55+s.level*8:(kind==='skill'?29:18)+(s.level-1)*6;
    if(e.armor===0)damage=Math.round(damage*1.3);
    if(weak)damage=Math.round(damage*1.5);
    return {damage,weak};
  }
  function hit(s,index,kind,events){
    const e=s.battle.enemies[index];
    if(!e||!e.hp)return;
    const {damage,weak}=strike(s,e,kind);
    if(weak){
      if(e.armor>0&&--e.armor===0)e.stun=true;
      s.combo=Math.min(3,s.combo+1);
    }
    e.hp=Math.max(0,e.hp-damage);
    events.push({to:'e'+index,amount:-damage,weak,broken:e.stun&&weak});
    note(s,e.name+' −'+damage+' HP'+(e.stun?' เกราะแตก เสียเทิร์น':weak?' โดนจุดอ่อน':''));
  }
  function intent(s,index){
    const b=s.battle,e=b.enemies[index];
    if(!e||!e.hp||e.stun)return null;
    const alive=s.party.map((h,i)=>h.hp?i:-1).filter(i=>i>=0);
    if(!alive.length)return null;
    const target=alive[(b.round+index)%alive.length];
    const heavy=e.kind==='boss'&&b.round%3===0;
    const damage=e.atk+(heavy?18:0);
    return {target,heavy,damage:s.party[target].guard?Math.ceil(damage*.35):damage};
  }
  function enemyTurn(s,events){
    const b=s.battle;
    b.enemies.forEach((e,i)=>{
      if(!e.hp)return;
      if(e.stun){
        e.stun=false;e.armor=foes[e.kind].armor;
        note(s,e.name+' เสียหลัก โจมตีไม่ได้');
        return;
      }
      const plan=intent(s,i);if(!plan)return;
      const {target,heavy,damage}=plan,h=s.party[target];
      h.hp=Math.max(0,h.hp-damage);
      events.push({from:'e'+i,to:'h'+target,amount:-damage});
      note(s,e.name+(heavy?' ใช้เขาจันทร์ดับใส่':' โจมตี')+heroes[target].name+' −'+damage+' HP');
    });
    s.party.forEach(h=>h.guard=false);
    if(s.party.every(h=>!h.hp)){
      s.battle=null;rest(s);note(s,'ทีมพ่ายแพ้ กลับไปตั้งหลักที่หมู่บ้านแล้วลองใหม่ได้');return;
    }
    b.round++;b.actor=s.party.findIndex(h=>h.hp>0);
  }
  function act(s,kind,target,events=[]){
    const b=s.battle;if(!b)return false;
    const i=b.actor,h=s.party[i],meta=heroes[i];
    if(!h||!h.hp)return false;
    target??=kind==='guard'?i:0;
    if(kind==='attack'||kind==='skill'){
      const e=b.enemies[target];if(!e||!e.hp)return false;
      if(kind==='skill'){
        if(h.mp<meta.cost)return false;
        h.mp-=meta.cost;
      }
      hit(s,target,kind,events);
    }else if(kind==='guard'){
      const ally=s.party[target];if(!ally?.hp||ally.guard)return false;
      ally.guard=true;h.mp=Math.min(maxMP(i,s.level),h.mp+3);
      events.push({to:'h'+target,guard:true});
      note(s,meta.name+(target===i?' ตั้งรับ':' คุ้มกัน'+heroes[target].name)+' และฟื้น MP');
    }else if(kind==='potion'){
      const ally=s.party[target];
      if(!ally||!s.potions||ally.hp===maxHP(target,s.level))return false;
      s.potions--;
      const amount=Math.min(80,maxHP(target,s.level)-ally.hp);
      ally.hp+=amount;events.push({to:'h'+target,amount});
      note(s,'ใช้ยากับ'+heroes[target].name+' +'+amount+' HP');
    }else if(kind==='combo'){
      if(s.combo<3)return false;
      s.combo=0;b.enemies.forEach((_,j)=>hit(s,j,'combo',events));
      note(s,'รุ่งอรุณสามประกาย โจมตีศัตรูทั้งกลุ่ม');
    }else if(kind==='bloom'){
      if(s.combo<3||!s.party.some((a,j)=>a.hp<maxHP(j,s.level)))return false;
      s.combo=0;
      s.party.forEach((a,j)=>{
        const amount=Math.min(35,maxHP(j,s.level)-a.hp);
        if(amount){a.hp+=amount;events.push({to:'h'+j,amount});}
      });
      note(s,'แสงผลิใบ ฟื้นพลังทั้งทีม');
    }else return false;
    if(finish(s))return true;
    let next=i+1;
    while(next<3&&!s.party[next].hp)next++;
    if(next<3)b.actor=next;
    else enemyTurn(s,events);
    return true;
  }
  function valid(s){if(!s||s.version!==1||!Number.isInteger(s.stage)||s.stage<0||s.stage>5||!Number.isInteger(s.level)||s.level<1||s.level>5||!Number.isInteger(s.xp)||s.xp<0||s.xp>=threshold(s.level)||!Array.isArray(s.party)||s.party.length!==3||!Number.isInteger(s.potions)||s.potions<0||s.potions>6||!Number.isInteger(s.combo)||s.combo<0||s.combo>3||!Array.isArray(s.log)||s.log.some(t=>typeof t!=='string'||t.length>500)||s.log.length>25||![null,'sun','forest'].includes(s.ending))return false;
    if(!s.party.every((h,i)=>h&&Number.isInteger(h.hp)&&h.hp>=0&&h.hp<=maxHP(i,s.level)&&Number.isInteger(h.mp)&&h.mp>=0&&h.mp<=maxMP(i,s.level)&&typeof h.guard==='boolean'))return false;
    if(s.battle){const b=s.battle;if(s.stage===5||!Number.isInteger(b.actor)||b.actor<0||b.actor>2||s.party[b.actor].hp===0||!Number.isInteger(b.round)||b.round<1||!Array.isArray(b.enemies)||b.enemies.length<1||b.enemies.length>2)return false;if(!b.enemies.some(e=>e?.hp>0)||!b.enemies.every(e=>e&&Object.hasOwn(foes,e.kind)&&e.name===foes[e.kind].name&&e.max===foes[e.kind].hp&&e.atk===foes[e.kind].atk&&e.xp===foes[e.kind].xp&&e.weak===foes[e.kind].weak&&Number.isInteger(e.hp)&&e.hp>=0&&e.hp<=e.max&&Number.isInteger(e.armor)&&e.armor>=0&&e.armor<=3&&typeof e.stun==='boolean'))return false;}
    return s.party.some(h=>h.hp>0)&&(!s.ending||s.stage===5);
  }
  return {heroes,foes,maxHP,maxMP,threshold,fresh,rest,start,act,valid,note,intent,strike};
})();
if(typeof module!=='undefined')module.exports=Arcania;
if(typeof document!=='undefined')(()=>{
  const G=Arcania,$=id=>document.getElementById(id),key='arcania-save-v1';
  const prefersQuiet=matchMedia('(prefers-reduced-motion: reduce)');
  const paths=[
    ['หมู่บ้านโคมดาว','เสียงจากชายป่า','ผู้เฒ่าฝากให้ทั้งสามตามหาเศษสุริยัน ก่อนออกจากหมู่บ้าน ลูเมียเห็นแสงสีเขียวลอยอยู่ใต้ต้นไม้','ออกเดินทางสู่ชายป่า'],
    ['เส้นทางเสียงกระซิบ','รอยเท้าในความมืด','หมาป่าเงาสองตัวขวางสะพานรากไม้ เรนหยิบลูกศรขึ้นมา “ถ้ามันวิ่งแยกกัน ฉันจะจัดการตัวหน้าเอง”','ข้ามสะพานรากไม้'],
    ['ซากวิหารแก้ว','หัวใจที่ยังเต้น','เสียงเต้นดังจากใต้แผ่นหิน ผู้พิทักษ์แก้วลืมตาขึ้น ไคเอลชี้ให้เห็นรอยร้าวที่คมดาบเข้าถึงได้','สำรวจวิหารแก้ว'],
    ['ประตูรากจันทร์','ทางเข้าใจกลางป่า','หมาป่าซุ่มอยู่หลังผู้พิทักษ์แก้ว เรนดึงสายธนูรอ ส่วนไคเอลเดินออกไปขวางทางมัน','ฝ่าประตูรากจันทร์'],
    ['ใจกลางป่าราตรี','ผู้พิทักษ์เศษสุริยัน','แสงบนหน้าผากกวางสว่างขึ้นทุกสามรอบ ระวังเขาจันทร์ดับและใช้เวทน้ำแข็งทำลายเกราะ','เผชิญหน้าผู้พิทักษ์'],
    ['ชะตาของแสง','แสงนี้เป็นของใคร','ไคเอลนึกถึงผู้คนที่รอรุ่งเช้า เรนมองดอกไม้ที่บานได้แค่ในความมืด ลูเมียวางเศษสุริยันบนมือคุณ']
  ];
  const endings={
    sun:['รุ่งอรุณที่หวนคืน','แสงแรกกลับมาถึงหมู่บ้าน ไคเอลออกตามหาน้องสาวอีกครั้ง ส่วนเรนกับลูเมียอยู่ช่วยกันหาทางให้ผืนป่าเติบโตใต้แสงอาทิตย์'],
    forest:['สัญญาแห่งพงไพร','เศษสุริยันจมลงใต้รากไม้ ดอกไม้เรืองแสงบานทั่วป่า ไคเอลนำเมล็ดพันธุ์กลับหมู่บ้าน ผู้คนเริ่มเรียนรู้ที่จะอยู่ใต้แสงดาว']
  };
  const weakness={steel:'ดาบ',ice:'น้ำแข็ง',arrow:'ธนู'};
  const rows={wisp:0,wolf:1,golem:2,boss:3};
  let state=G.fresh(),target=0,picker='',locked=false,audio,sound=false,issue='';
  const text=(id,value)=>{$(id).textContent=value;};
  function readSave(){
    try{
      const raw=localStorage.getItem(key);
      if(!raw)return;
      const saved=JSON.parse(raw);
      if(!G.valid(saved)){issue='เปิดเซฟเดิมไม่ได้';return;}
      state=saved;
    }catch{issue='เปิดเซฟเดิมไม่ได้';}
  }
  function save(){
    try{localStorage.setItem(key,JSON.stringify(state));issue='';}
    catch{issue='บันทึกไม่ได้ในเบราว์เซอร์นี้';}
    text('save-status',issue||'บันทึกแล้วในเครื่องนี้');
  }
  function tone(notes){
    if(!sound)return;
    try{
      audio??=new (window.AudioContext||window.webkitAudioContext)();
      audio.resume();
      notes.forEach((pitch,i)=>{
        const start=audio.currentTime+i*.075,o=audio.createOscillator(),g=audio.createGain();
        o.type='triangle';o.frequency.value=pitch;
        g.gain.setValueAtTime(.03,start);g.gain.exponentialRampToValueAtTime(.001,start+.2);
        o.connect(g);g.connect(audio.destination);o.start(start);o.stop(start+.22);
      });
    }catch{sound=false;text('sound','เสียงไม่พร้อม');$('sound').setAttribute('aria-pressed','false');}
  }
  function button(label,fn,{hint='',disabled=false,style='',into='actions'}={}){
    const b=document.createElement('button');
    b.type='button';b.className=style;b.textContent=label;b.disabled=disabled;
    if(hint){const sub=document.createElement('small');sub.textContent=hint;b.append(sub);}
    b.onclick=()=>{if(!locked){tone([392]);fn();}};
    $(into).append(b);return b;
  }
  const meter=(value,max,cls='')=>'<span class="meter '+cls+'"><i style="width:'+(100*value/max)+'%"></i></span>';
  function figure(index,enemy=false){
    const e=enemy&&state.battle.enemies[index];
    const n=document.createElement(enemy?'button':'div');
    n.id=(enemy?'e':'h')+index;n.dataset.index=index;
    n.className='figure'+(enemy?' enemy '+e.kind+(target===index?' selected':''):!state.party[index].hp?' fallen':state.battle?.actor===index?' current':'');
    const row=enemy?rows[e.kind]:index;
    n.style.setProperty('--row',row*100/3+'%');n.style.setProperty('--lag',-index*.4+'s');
    n.innerHTML='<span class="sprite" aria-hidden="true"></span>';
    if(enemy){
      n.setAttribute('aria-label','เล็ง'+e.name+' ตัวที่ '+(index+1));
      n.setAttribute('aria-pressed',String(index===target));
      n.onclick=()=>select(index);
    }else n.setAttribute('aria-hidden','true');
    $('figures').append(n);
  }
  function renderScene(){
    const b=state.battle;
    if(b&&!b.enemies[target]?.hp)target=b.enemies.findIndex(e=>e.hp>0);
    $('scene').dataset.stage=state.stage;$('scene').dataset.end=state.ending||'';
    $('figures').replaceChildren();
    G.heroes.forEach((_,i)=>figure(i));
    if(b)b.enemies.forEach((e,i)=>{if(e.hp)figure(i,true);});
    else{
      const orb=document.createElement('div');orb.className='figure familiar';orb.style.setProperty('--row','100%');
      orb.innerHTML='<span class="sprite" aria-hidden="true"></span>';$('figures').append(orb);
    }
  }
  function renderTeam(){
    text('team','คณะเดินทาง · เลเวล '+state.level);
    text('xp',state.level===5?'เลเวลสูงสุด':state.xp+' / '+G.threshold(state.level)+' EXP');
    $('party').innerHTML=state.party.map((h,i)=>{
      const meta=G.heroes[i],active=state.battle?.actor===i;
      const hp=G.maxHP(i,state.level),mp=G.maxMP(i,state.level);
      const badge=!h.hp?'หมดสติ':h.guard?'มีคนคุ้มกัน':active?'ถึงตาเดิน':['อัศวิน','นักเวท','พราน'][i];
      return '<article class="'+(!h.hp?'fallen':active?'active':'')+'"><div class="hero-line"><b>'+meta.name+'</b><small>'+badge+'</small></div>'+
        '<div class="stat"><b>HP</b><span>'+h.hp+'/'+hp+'</span></div>'+meter(h.hp,hp)+
        '<div class="stat mp"><b>MP</b><span>'+h.mp+'/'+mp+'</span></div>'+meter(h.mp,mp,'mp')+'</article>';
    }).join('');
  }
  function select(i){
    if(locked||!state.battle?.enemies[i]?.hp)return;
    target=i;picker='';
    state.battle.enemies.forEach((e,j)=>{
      if(!e.hp)return;
      $('e'+j).classList.toggle('selected',j===i);
      $('e'+j).setAttribute('aria-pressed',String(j===i));
      $('target'+j).setAttribute('aria-pressed',String(j===i));
    });
    commands();
  }
  function renderEnemies(){
    const b=state.battle;
    $('combat').hidden=!b;$('enemies').replaceChildren();if(!b)return;
    b.enemies.forEach((e,i)=>{
      if(!e.hp)return;
      const plan=G.intent(state,i);
      const title=e.name+(b.enemies[0].kind===b.enemies[1]?.kind?' '+(i+1):'');
      const intent=plan?(plan.heavy?'เขาจันทร์ดับ: ':'เล็ง ')+G.heroes[plan.target].name+' −'+plan.damage+' HP':'เสียเทิร์นนี้';
      const n=button('',()=>select(i),{into:'enemies'});n.id='target'+i;n.setAttribute('aria-pressed',String(i===target));
      n.innerHTML='<b>'+title+'</b><span class="enemy-hp">'+e.hp+'/'+e.max+' HP</span>'+meter(e.hp,e.max)+
        '<small>แพ้'+weakness[e.weak]+' · '+(e.armor?'เกราะ '+e.armor:'เกราะแตก')+'</small><small class="intent">'+intent+'</small>';
    });
  }
  function commands(){
    const b=state.battle,loc=paths[state.stage],rested=state.party.every((h,i)=>h.hp===G.maxHP(i,state.level)&&h.mp===G.maxMP(i,state.level))&&state.potions>=4;
    $('commands').classList.toggle('battle',!!b);
    $('actions').replaceChildren();$('targets').replaceChildren();$('targets').hidden=!picker;
    $('actions').hidden=!!picker;
    text('resources',state.ending?'':'ยา '+state.potions+' ขวด · แสง '+state.combo+'/3');
    text('feedback','');
    if(state.ending){
      const [title,line]=endings[state.ending];text('title',title);text('copy',line);
      button('เล่นอีกครั้ง',reset,{style:'primary'});return;
    }
    if(!b){
      text('title',loc[1]);text('copy',loc[2]);
      if(state.stage<5){
        button(loc[3],()=>{G.start(state);target=state.battle.enemies.findIndex(e=>e.hp>0);commit();},{style:'primary'});
        button('พักที่หมู่บ้าน',()=>{G.rest(state);commit();},{disabled:rested});
        if(rested&&state.stage===0&&state.log.length===1)text('feedback','');
        else text('feedback',state.log[0]);
      }else{
        for(const [end,label] of [['sun','คืนแสงให้หมู่บ้าน'],['forest','คืนพลังให้ผืนป่า']]){
          button(label,()=>{state.ending=end;G.note(state,label);commit();tone([392,494,587,784]);},{style:end==='sun'?'primary':''});
        }
      }
      return;
    }
    const i=b.actor,hero=G.heroes[i],e=b.enemies[target],hurt=state.party.some((h,j)=>h.hp<G.maxHP(j,state.level));
    text('title',hero.name+' จะทำอะไร?');
    text('copy','');
    if(picker){
      const pick=(label,fn,hint,disabled=false)=>button(label,fn,{hint,disabled,into:'targets'});
      if(picker==='light'){
        text('title','ใช้แสง 3 แต้ม');
        pick('รุ่งอรุณสามประกาย',()=>play('combo'),'โจมตีทั้งฝูง '+(55+state.level*8));
        pick('แสงผลิใบ',()=>play('bloom'),'ฟื้นทั้งทีม 35 HP',!hurt);
      }else{
        const guard=picker==='guard';
        text('title',guard?'คุ้มกันใคร?':'ให้ยาใคร?');
        state.party.forEach((h,j)=>{
          const gain=Math.min(80,G.maxHP(j,state.level)-h.hp);
          pick(G.heroes[j].name,()=>play(picker,j),guard?(h.guard?'คุ้มกันแล้ว':h.hp?'ลดความเสียหาย 65%':'หมดสติ'):gain?'+'+gain+' HP':'พลังเต็ม',guard?!h.hp||h.guard:!gain);
        });
      }
      pick('ยกเลิก',()=>{picker='';commands();},'');return;
    }
    for(const kind of ['attack','skill']){
      const {damage,weak}=G.strike(state,e,kind),skill=kind==='skill';
      const hint=(weak?'จุดอ่อน ':'')+damage+(skill?' · '+hero.cost+' MP':'');
      button(skill?hero.skill:'โจมตี',()=>play(kind,target),{hint,style:(!skill?'primary ':'')+(weak?'strong':''),disabled:skill&&state.party[i].mp<hero.cost});
    }
    const choose=(kind)=>{picker=kind;commands();};
    button('คุ้มกัน',()=>choose('guard'),{hint:'+3 MP'});
    button('ใช้ยา',()=>choose('potion'),{disabled:!state.potions||!hurt,hint:'ฟื้น 80 HP'});
    button('ท่าประสาน',()=>choose('light'),{disabled:state.combo<3,hint:state.combo===3?'โจมตีหรือฟื้นพลัง':'แสง '+state.combo+'/3',style:state.combo===3?'charged':''});
    if(b.round===1&&b.actor===0)text('feedback',b.enemies.length>1?'แตะศัตรูในฉากหรือเลือกชื่อเพื่อเปลี่ยนเป้าหมาย':'ทุก 3 รอบ กวางจะใช้เขาจันทร์ดับ');
    else text('feedback',state.log[0]);
  }
  function render(){
    text('area-title',paths[state.stage][0]);
    text('round',state.battle?'รอบ '+state.battle.round:state.stage===5?'บทส่งท้าย':'ด่าน '+(state.stage+1)+'/5');
    $('route').innerHTML=Array.from({length:5},(_,i)=>'<i class="'+(i<state.stage?'done':i===state.stage?'next':'')+'"></i>').join('');
    renderScene();renderTeam();renderEnemies();commands();
    $('log').replaceChildren();
    for(const entry of state.log.slice(0,10)){
      const li=document.createElement('li');li.textContent=entry;$('log').append(li);
    }
  }
  function commit(){picker='';save();render();}
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function castTrail(from,to,style){
    const a=$(from),b=$(to);
    if(!a||!b||a===b)return;
    const x=a.offsetLeft+a.offsetWidth*.55,y=a.offsetTop+a.offsetHeight*.48;
    const dx=b.offsetLeft+b.offsetWidth*.5-x,dy=b.offsetTop+b.offsetHeight*.48-y;
    const trail=document.createElement('span');trail.className='trail-light '+style;
    trail.style.left=x+'px';trail.style.top=y+'px';
    trail.style.setProperty('--dx',dx+'px');trail.style.setProperty('--dy',dy+'px');
    trail.style.setProperty('--angle',Math.atan2(dy,dx)+'rad');
    $('impact').append(trail);setTimeout(()=>trail.remove(),280);
  }
  function impact(event){
    const n=$(event.to);if(!n)return;
    const float=document.createElement('div');float.className='float';
    if(event.guard||event.amount>0)float.classList.add('heal');
    else n.classList.add('struck');
    float.textContent=event.guard?'คุ้มกัน':(event.amount>0?'+':'')+event.amount+(event.broken?' เกราะแตก':event.weak?' !':'');
    float.style.left=(n.offsetLeft+n.offsetWidth/2)+'px';float.style.top=(n.offsetTop+n.offsetHeight*.12)+'px';
    $('impact').append(float);setTimeout(()=>float.remove(),640);
    tone(event.guard||event.amount>0?[523,659]:event.weak?[392,587]:[246]);
  }
  async function play(kind,who){
    if(locked||!state.battle)return;
    const actor=state.battle.actor,events=[];
    if(!G.act(state,kind,who,events))return;
    locked=true;save();
    $('commands').classList.add('busy');$('restart').disabled=true;
    try{
      if(!prefersQuiet.matches){
        const team=kind==='combo'||kind==='bloom';
        const cast=team?state.party.map((_,j)=>$('h'+j)):[$('h'+actor)];
        cast.forEach(n=>n?.classList.add('acting'));
        const own=events.filter(e=>!e.from);
        for(const e of own){
          if(kind==='potion'||kind==='guard'||kind==='bloom')castTrail('h'+actor,e.to,'green');
          else if(kind==='combo')cast.forEach(n=>castTrail(n.id,e.to,'gold'));
          else castTrail('h'+actor,e.to,['gold','ice','green'][actor]);
        }
        await wait(225);own.forEach(impact);
        await wait(245);
        const inbound=events.filter(e=>e.from);
        if(inbound.length){
          for(const e of inbound){$(e.from)?.classList.add('acting');castTrail(e.from,e.to,'coral');}
          await wait(195);inbound.forEach(impact);await wait(295);
        }
      }
    }finally{
      locked=false;picker='';$('commands').classList.remove('busy');$('restart').disabled=false;render();
    }
  }
  function reset(){
    if(locked||!confirm('เริ่มใหม่ตั้งแต่หมู่บ้านโคมดาว? เซฟเดิมจะถูกแทนที่'))return;
    state=G.fresh();target=0;commit();
  }
  $('restart').onclick=reset;
  $('sound').onclick=()=>{sound=!sound;text('sound',sound?'ปิดเสียง':'เปิดเสียง');$('sound').setAttribute('aria-pressed',String(sound));tone([392,494,587]);};
  const light=document.querySelector('.light');
  for(let i=0;i<15;i++){
    const spark=document.createElement('i');
    spark.style.cssText='left:'+((i*37+4)%96)+'%;top:'+((i*41+15)%72+5)+'%;animation-delay:-'+(i*.74)+'s';
    light.append(spark);
  }
  readSave();text('save-status',issue||'บันทึกอัตโนมัติในเครื่องนี้');render();
})();
