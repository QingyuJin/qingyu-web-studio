const localScreens = new Set(["servicedesk", "fieldops", "docops", "flowdesk", "watchtower"])
// The studio preview inherits rewrites to the live application. Keep its
// portfolio links on evidence until a separate preview database is connected.
const studioPreview = /^qingyu-web-studio-[a-z0-9-]+\.vercel\.app$/i.test(globalThis.location?.hostname ?? "")
const previewLabels = {
  "zh-Hant": "預覽版提供操作畫面，完整流程可在本機重跑",
  en: "Preview evidence only. Run the full workflow locally.",
  ja: "プレビューは画面のみ。操作はローカル環境で確認できます。",
  ko: "미리보기는 화면만 제공하며 로컬에서 실행할 수 있습니다.",
}

const copy = {
  "zh-Hant": {
    screen: "本機僅提供既有截圖",
    clientSite: "瀏覽客戶官網",
    deliverables: "交付清單",
    replay: "事件回放，尚未實機串接",
    replayAction: "回放簽章事件",
    sample: "瀏覽原對話樣板",
    sampleCaption: "原對話樣板截圖。請開啟事件回放，核對簽章與草稿流程。",
    simulation: "模擬展示",
    credits: "我負責流程設計與驗收條件。這次改版由 Codex 協助實作與測試。可依上方步驟重跑，結果限於展示環境。",
    editorial: "Codex 協助整理案例與驗證步驟。操作範圍以本頁列出的功能為準。",
  },
  en: {
    screen: "Screenshot only in this local preview",
    clientSite: "Visit the client site in Chinese",
    deliverables: "Deliverables",
    replay: "Event replay only. No live LINE connection.",
    replayAction: "Replay signed events",
    sample: "View the original chat prototype",
    sampleCaption: "Original chat prototype. Open the replay to inspect signature verification and draft creation.",
    simulation: "Simulation",
    credits: "I defined the workflow and acceptance criteria. Codex assisted with implementation and testing for this upgrade. The steps above are repeatable in the demo environment.",
    editorial: "Codex assisted with the case write-up and review steps. The scope is limited to the features listed here.",
  },
  ja: {
    screen: "ローカル版は画面のみ",
    clientSite: "お客様の公式サイト（中国語）",
    deliverables: "納品内容",
    replay: "イベント再生のみ。実機未接続。",
    replayAction: "署名付きイベントを再生",
    sample: "元のチャット例を見る",
    sampleCaption: "元のチャット例。署名検証と下書き作成はイベント再生で確認できます。",
    simulation: "シミュレーション",
  },
  ko: {
    screen: "로컬 미리보기에서는 화면만 제공",
    clientSite: "고객 웹사이트 방문 (중국어)",
    deliverables: "제공 항목",
    replay: "이벤트 재생 전용. 실제 계정에 연결되지 않음.",
    replayAction: "서명된 이벤트 재생",
    sample: "기존 대화 예시 보기",
    sampleCaption: "기존 대화 예시입니다. 서명 검증과 초안 작성은 이벤트 재생에서 확인할 수 있습니다.",
    simulation: "시뮬레이션",
  },
}

export function workLink(path, locale) {
  if (locale === "zh-Hant") return path
  return path + (path.includes("?") ? "&" : "?") + "lang=" + locale
}

export function getCaseAccess(item, locale, labels, local = import.meta.env?.VITE_PORTFOLIO_LOCAL === "1" || globalThis.location?.hostname === "127.0.0.1", preview = studioPreview) {
  const words = copy[locale] ?? copy["zh-Hant"]
  const previewOnly = preview && /^\/works\/[^/]+\/app(?:\/|$)/.test(item.entryPath)
  const screenOnly = previewOnly || (local && localScreens.has(item.slug))
  const replay = item.slug === "linebot"
  const previewStatus = (replay ? words.replay + " · " : "") + (previewLabels[locale] ?? previewLabels.en)
  const capture = previewOnly && replay ? "/studio/work/line-replay.png" : item.screenshot
  const search = item.slug === "rag-consultant" && local && ["en", "zh-Hant"].includes(locale)
  const upgraded = replay || item.slug === "quoteflow" || item.slug === "bookcrm"
  const href = screenOnly ? capture : item.entryPath + (item.entryPath.includes("?") ? "&" : "?") + "lang=" + locale
  const normalStatus = item.nature === "product" ? labels.working : item.nature === "client" ? labels.liveSite : words.simulation
  return {
    href,
    screenOnly,
    clientSite: item.clientSite && words.clientSite,
    deliverables: item.clientSite && words.deliverables,
    status: previewOnly ? previewStatus : search ? (locale === "en" ? "Local retrieval · Sample files" : "本機檢索 · 自製文件") : screenOnly ? words.screen : replay ? words.replay : normalStatus,
    action: screenOnly ? labels.inspect : replay ? words.replayAction : labels.open,
    caption: previewOnly ? previewStatus : replay ? words.sampleCaption : item.nature === "client" ? labels.screenshotClient : labels.screenshotNote,
    sample: replay ? words.sample : null,
    credit: upgraded ? words.credits : words.editorial,
  }
}
