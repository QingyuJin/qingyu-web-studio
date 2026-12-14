import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import WorkCasePage from "./WorkCasePage"
import { studioWorks } from "./studioContent"
import { getCaseAccess } from "./caseAccess"
import { studioWords } from "./studioWords"
import { getWorkCaseContent } from "./workCaseI18n"

let locale = "zh-Hant"
vi.mock("../i18n/LocaleContext", () => ({ useLocale: () => ({ locale }) }))
vi.mock("./SiteLayout", () => ({ default: ({ children }) => children }))
vi.mock("./Seo", () => ({ default: () => null }))

function render(slug, language = "zh-Hant") {
  locale = language
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/works/${slug}`]}><WorkCasePage slug={slug} /></MemoryRouter>)
}

describe("work case pages", () => {
  it("uses one compact structure for system work", () => {
    const html = render("quoteflow")
    expect(html).toContain("QuoteFlow")
    expect(html).toContain("使用情境與問題")
    expect(html).toContain("核心流程")
    expect(html).toContain('href="/works/quoteflow/app/sales?lang=zh-Hant"')
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).not.toContain("Pricing")
    expect(html).not.toContain("Deliverables")
  })

  it("renders the English detail interface without Chinese fallback text", () => {
    const html = render("quoteflow", "en")
    expect(html).toContain("The situation")
    expect(html).toContain("Core flow")
    expect(html).not.toMatch(/[\u3400-\u9fff]/u)
  })

  it("keeps all English and Korean cases free of Chinese fallback content", () => {
    for (const language of ["en", "ko"]) {
      for (const item of studioWorks) {
        const html = render(item.slug, language)
        expect(html, `${item.slug} ${language}`).not.toMatch(/[\u3400-\u9fff]/u)
        expect(html).toContain(`lang=${language}`)
      }
    }
  })

  it("does not render another project for an unknown slug", () => {
    const html = render("unknown-work")
    expect(html).toContain("404")
    expect(html).toContain("這一頁不存在")
    expect(html).not.toContain("QuoteFlow")
  })

  it("exposes replay separately from the original LINE conversation demo", () => {
    const html = render("linebot")
    expect(html).toContain("事件回放，尚未實機串接")
    expect(html).toContain("webhookEventId")
    expect(html).toContain('href="/works/quoteflow/app/line?lang=zh-Hant"')
    expect(html).toContain('href="/demo/linebot?lang=zh-Hant"')
    expect(render("linebot", "en")).toContain("No live LINE connection")
  })

  it("distinguishes the local client-site walkthrough from the contractor's own site", () => {
    const html = render("xinjiang")
    expect(html).toContain('href="/demo/xinjiang?lang=zh-Hant"')
    expect(html).toContain('href="https://xinjiang-website.vercel.app/"')
    expect(html).toContain("交付清單")
    expect(html).toContain("請勿送出測試詢價")
    const english = render("xinjiang", "en")
    expect(english).toContain("Client project")
    expect(english).toContain("Deliverables")
    expect(english).toContain("Do not submit")
  })

  it("gives reviewers a repeatable workflow and explicit checks", () => {
    expect(render("quoteflow", "en")).toContain("Reopen v1")
    expect(render("quoteflow")).toContain("確認 v2")
    expect(render("bookcrm", "en")).toContain("package balance")
    expect(render("bookcrm")).toContain("核對套票餘額")
    for (const source of studioWorks) {
      for (const language of ["zh-Hant", "en"]) {
        const html = render(source.slug, language)
        const content = getWorkCaseContent(source, language)
        expect(content.steps.length).toBeGreaterThanOrEqual(3)
        expect(content.approach, source.slug).toBeTruthy()
        expect(content.check, source.slug).toBeTruthy()
        expect(html).toContain("Codex")
        expect(html).toContain(source.screenshot)
      }
    }
  })

  it("keeps preview links away from production workspace rewrites", () => {
    for (const language of ["en", "zh-Hant"]) {
      for (const item of studioWorks) {
        const preview = getCaseAccess(item, language, studioWords[language], false, true)
        expect(preview.href).not.toMatch(/^\/works\/[^/]+\/app/)
        const workspace = item.nature === "product"
        expect(preview.screenOnly, item.slug).toBe(workspace)
        if (item.slug === "linebot") {
          expect(preview.href).toBe("/studio/work/line-replay.png")
          expect(preview.status).toMatch(/事件回放，尚未實機串接|No live LINE connection/)
        }
        if (workspace) expect(preview.status).toMatch(/本機|locally/)
      }
    }
  })

  it("keeps the original product links while offering screenshots locally", () => {
    const screens = studioWorks.filter(item => getCaseAccess(item, "en", studioWords.en, true).screenOnly)
    expect(screens.map(item => item.slug).sort()).toEqual(["docops", "fieldops", "flowdesk", "servicedesk", "watchtower"])
    for (const item of screens) {
      expect(getCaseAccess(item, "en", studioWords.en, true).href).toBe(item.screenshot)
      expect(getCaseAccess(item, "en", studioWords.en, false).href).toBe(item.entryPath + "?lang=en")
    }
  })
})
