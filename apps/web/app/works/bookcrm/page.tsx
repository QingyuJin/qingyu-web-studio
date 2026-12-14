import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";

const title = "預約會員管理系統｜BookCRM｜晴宇 Qingyu Web";
const description = "BookCRM 串起線上預約、員工行程、會員紀錄與店家營運，讓每一次服務都有後續。";
const canonical = "https://www.qingyuweb.com/works/bookcrm";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical },
  robots: { index: true, follow: true },
  openGraph: {
    title,
    description,
    type: "website",
    url: canonical,
    images:[{url:"https://www.qingyuweb.com/bookcrm-og.png",width:1200,height:630}],
  },
  twitter: { card:"summary_large_image",title,description,images:["https://www.qingyuweb.com/bookcrm-og.png"] },
};

const roles = [
  ["customer", "我是顧客", "選服務、選時間，完成預約"],
  ["staff", "我是員工", "看今天、報到、開始與完成"],
  ["manager", "我是店長", "掌握預約、顧客與營運"],
] as const;

const capabilities = [
  ["不撞時段", "班表、服務時間與設備一起計算。"],
  ["顧客記得住", "預約、消費、套票都留著。"],
  ["團隊看得懂", "每個人只看到需要的資訊。"],
  ["掌握營運", "資料直接從每次服務累積。"],
] as const;

export default function BookCrmLandingPage() {
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "BookCRM 預約・會員・營運系統",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    description,
    url: canonical,
  };

  return (
    <main className="min-h-screen bg-[#f5f2eb] text-[#17201d]">
      <script
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replaceAll("<", "\\u003c") }}
        type="application/ld+json"
      />
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-5 py-6 sm:px-8" aria-label="BookCRM 導覽">
        <Link className="text-sm font-semibold tracking-[-0.02em]" href="/">晴宇 Qingyu Web</Link>
        <a className="text-xs font-semibold text-[#56645f]" href="#how-it-works">怎麼運作</a>
      </nav>

      <section className="mx-auto grid min-h-[72vh] max-w-7xl content-center gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[1.05fr_.95fr] lg:items-center">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#687d72]">BookCRM</p>
          <h1 className="mt-6 max-w-4xl text-balance font-serif text-[clamp(3rem,7vw,6.6rem)] font-semibold leading-[.97] tracking-[-.065em]">
            預約、會員、營運
            <br />一套就好。
          </h1>
          <p className="mt-7 max-w-lg text-base font-medium leading-8 text-[#66716c]">
            客人自己約。員工看行程。店家掌握全店。
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              className="inline-flex min-h-12 items-center rounded-full bg-[#233c34] px-6 text-sm font-semibold text-white transition hover:bg-[#172a24] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#233c34]"
              href="/works/bookcrm/app/customer"
            >
              直接體驗
            </Link>
            <a className="inline-flex min-h-12 items-center px-3 text-sm font-semibold text-[#41534c]" href="#roles">
              選擇視角
            </a>
          </div>
        </div>

        <div className="overflow-hidden rounded-[2rem] border border-[#d4d9d2] bg-[#fbfaf6]">
          <Image src="/bookcrm-og.png" alt="BookCRM 品牌視覺" width={1200} height={630} priority className="h-auto w-full"/>
          <p className="border-t border-[#d4d9d2] p-6 text-sm leading-7 text-[#68736e]">沐里肌膚管理 MORI Skin Studio<br/>你的獨立體驗工作室。</p>
        </div>
      </section>

      <section className="border-y border-[#d7dbd4] bg-[#fbfaf6]" id="how-it-works">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 md:py-20">
          <p className="text-[10px] font-semibold tracking-[.16em] text-[#687d72]">一次預約</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-.05em] sm:text-5xl">後面全部接起來。</h2>
          <ol className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-[#d7dbd4] bg-[#d7dbd4] sm:grid-cols-5">
            {["預約", "報到", "完成", "會員紀錄", "回訪"].map((step, index) => (
              <li className="bg-white p-5" key={step}>
                <span className="text-[10px] font-semibold text-[#89928d]">0{index + 1}</span>
                <p className="mt-8 text-sm font-semibold">{step}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-16 sm:px-8 md:py-20" id="roles">
        <p className="text-[10px] font-semibold tracking-[.16em] text-[#687d72]">快速體驗</p>
        <h2 className="mt-3 text-3xl font-semibold tracking-[-.05em] sm:text-5xl">你今天要做什麼？</h2>
        <div className="mt-9 grid gap-3 md:grid-cols-3">
          {roles.map(([role, name, copy], index) => (
            <Link
              className="group rounded-2xl border border-[#d4d9d2] bg-[#fbfaf6] p-6 transition hover:border-[#81968c] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#233c34]"
              href={`/works/bookcrm/app/${role}`}
              key={role}
            >
              <span className="text-[10px] font-semibold text-[#89928d]">0{index + 1}</span>
              <h3 className="mt-10 text-xl font-semibold">{name}</h3>
              <p className="mt-2 text-sm font-medium leading-6 text-[#68736e]">{copy}</p>
              <span className="mt-6 block text-xs font-semibold text-[#3d5c50]">進入 →</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="bg-[#1b2d27] text-white">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 md:py-20">
          <p className="text-[10px] font-semibold tracking-[.16em] text-[#a8beb5]">真正在運作</p>
          <div className="mt-8 grid gap-px overflow-hidden rounded-2xl bg-white/10 md:grid-cols-2">
            {capabilities.map(([name, copy]) => (
              <article className="bg-[#1b2d27] p-6 sm:p-8" key={name}>
                <h2 className="text-xl font-semibold">{name}</h2>
                <p className="mt-3 text-sm font-medium leading-7 text-white/58">{copy}</p>
              </article>
            ))}
          </div>
          <details className="mt-8 border-y border-white/12 py-1">
            <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">了解系統架構</summary>
            <p className="border-t border-white/12 py-5 text-sm leading-7 text-white/58">
              PostgreSQL、身分驗證、角色權限、排程引擎、付款介面、通知佇列、稽核紀錄與營運統計。
            </p>
          </details>
        </div>
      </section>
    </main>
  );
}
