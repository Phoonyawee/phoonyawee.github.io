// @flow strict
import Image from 'next/image';
import Link from 'next/link';
import { projectsData } from '@/utils/data/projects-data';

function Blog() {
  const products = [
    {
      "id": 2,
      "name": "Shards of Arcania — เศษแสงแห่งอาร์คาเนีย",
      "description": "เกม RPG แฟนตาซี จัดทีม 3 นักเดินทาง ต่อสู้แบบผลัดตา เก็บเลเวล และเลือกชะตาของโลกผ่านตอนจบ 2 แบบ",
      "tags": [
        "RPG",
        "Turn-based",
        "JavaScript"
      ],
      "link": "/games/arcania/"
    },
    {
      "id": 3,
      "name": "NIGHTFALL — นักล่าราตรี",
      "description": "เกมเอาตัวรอด หลบฝูงมอนสเตอร์ ยิงอัตโนมัติ เก็บ EXP เลือกอัปเกรด และโค่นบอสเมื่อรอดครบ 3 นาที",
      "tags": [
        "Survival",
        "Canvas 2D",
        "JavaScript"
      ],
      "link": "/games/nightfall/"
    },
    {
      "id": 4,
      "name": "Little Meadow — ฟาร์มริมทุ่ง",
      "description": "เกมฟาร์มบรรยากาศอบอุ่น ปลูกผัก รดน้ำ เก็บเกี่ยว ขายผลผลิต และขยายสวน พร้อมบันทึกความคืบหน้าอัตโนมัติ",
      "tags": [
        "Farming",
        "Simulation",
        "JavaScript"
      ],
      "link": "/games/little-meadow/"
    },
    {
      "id": 5,
      "name": "SKYDROP — ร่มดิ่งเกาะร้าง",
      "description": "เกม battle royale 3 มิติแนวการ์ตูน กระโดดร่มลงเกาะ เก็บอาวุธ ขับรถบักกี้ หนีวงที่หดลง แข่งกับบอท 19 ตัวให้เป็นคนสุดท้าย มีเกาะประจำวันให้แข่งกับเพื่อนและแชร์ผลได้ เล่นบนมือถือได้",
      "image": "/image/skydrop.jpg",
      "tags": [
        "Battle Royale",
        "Three.js",
        "Mobile"
      ],
      "link": "/games/skydrop/"
    },
  ];

  return (
    <div id="products" className="relative z-50 border-t my-12 lg:my-24 border-[#25213b]">
      <div className="w-[100px] h-[100px] bg-violet-100 rounded-full absolute top-6 left-[42%] translate-x-1/2 filter blur-3xl opacity-20"></div>

      <div className="flex justify-center -translate-y-[1px]">
        <div className="w-3/4">
          <div className="h-[1px] bg-gradient-to-r from-transparent via-violet-500 to-transparent w-full" />
        </div>
      </div>

      <div className="flex justify-center my-5 lg:py-8">
        <div className="flex items-center">
          <span className="w-24 h-[2px] bg-[#1a1443]"></span>
          <span className="bg-[#1a1443] w-fit text-white p-2 px-5 text-xl rounded-md">
            Products
          </span>
          <span className="w-24 h-[2px] bg-[#1a1443]"></span>
        </div>
      </div>

      <h2 className="px-4 mb-5 text-xl font-semibold text-[#16f2b3]">Projects</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5 lg:gap-8 px-4">
        {projectsData.filter((project) => project.demo || project.code).map((project) => (
          <article key={project.id} className="rounded-xl border border-[#2d2d6b] bg-[#0d1224] p-6 shadow-lg">
            <h3 className="text-[#16f2b3] font-semibold text-lg mb-2">{project.name}</h3>
            <p className="text-gray-400 text-sm leading-relaxed mb-4">{project.description}</p>
            <div className="flex flex-wrap gap-3">
              {project.demo && (
                <a href={project.demo} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-md bg-[#16f2b3] px-4 py-2 font-semibold text-[#0d3320] transition hover:bg-white">
                  Live Demo
                </a>
              )}
              {project.code && (
                <a href={project.code} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-md border border-[#16f2b3] px-4 py-2 font-semibold text-[#16f2b3] transition hover:bg-[#16f2b3] hover:text-[#0d3320]">
                  View source
                </a>
              )}
            </div>
          </article>
        ))}
      </div>

      <h2 className="px-4 mt-10 mb-5 text-xl font-semibold text-[#16f2b3]">Minigames</h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5 lg:gap-8 px-4">
        {products.map((product) => (
          <Link
            key={product.id}
            href={product.link}
            target="_blank"
            rel="noopener noreferrer"
            className="group block rounded-xl border border-[#2d2d6b] bg-[#0d1224] p-6 shadow-lg hover:border-violet-500 hover:shadow-violet-500/20 transition-all duration-300 hover:-translate-y-1"
          >
            {product.image && (
              <Image
                src={product.image}
                alt={`ภาพจากเกม ${product.name}`}
                width={1200}
                height={675}
                className="mb-4 aspect-video w-full rounded-md object-cover"
              />
            )}
            <h3 className="text-[#16f2b3] font-semibold text-lg mb-2 group-hover:text-white transition-colors">
              {product.name}
            </h3>
            <p className="text-gray-400 text-sm leading-relaxed mb-4">
              {product.description}
            </p>
            <div className="flex flex-wrap gap-2">
              {product.tags.map((tag, i) => (
                <span
                  key={i}
                  className="text-xs px-3 py-1 rounded-full bg-violet-900/40 text-violet-300 border border-violet-700/40"
                >
                  {tag}
                </span>
              ))}
            </div>
            <div className="mt-4 text-xs text-violet-400 group-hover:text-violet-300 transition-colors">
              เล่นเกม →
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default Blog;
