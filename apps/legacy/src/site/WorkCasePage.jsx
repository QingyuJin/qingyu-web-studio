import { useEffect, useRef } from "react"
import { Link, useParams } from "react-router-dom"
import { useLocale } from "../i18n/LocaleContext"
import Seo from "./Seo"
import SiteLayout from "./SiteLayout"
import { studioWorks } from "./studioContent"
import { studioWords } from "./studioWords"
import { StudioCta, SectionIntro } from "./StudioParts"
import { getWorkCaseContent } from "./workCaseI18n"
import { getCaseAccess, workLink } from "./caseAccess"
import { getLocalizedWork, getWorkGroupText } from "./portfolioI18n"
import { trackEvent } from "./marketing"
import NotFoundPage from "./NotFoundPage"

export default function WorkCasePage({ slug: fixedSlug }) {
  const params = useParams()
  const { locale } = useLocale()
  const source = studioWorks.find((item) => item.slug === (fixedSlug ?? params.slug))
  const dialog = useRef(null)
  const player = useRef(null)
  const clip = useRef(null)
  useEffect(() => {
    if (source) trackEvent("work_view", { work_slug: source.slug, evidence_type: source.evidence })
  }, [source])
  if (!source) return <NotFoundPage />
  const c = studioWords[locale] ?? studioWords["zh-Hant"]
  const zh = locale === "zh-Hant"
  const watch = source.slug === "quoteflow" && (zh || locale === "en")
    ? zh ? "觀看 60 秒操作錄影 · 英文字幕" : "Watch the 60-second demo · English captions"
    : null
  const item = getLocalizedWork(source, locale)
  const content = getWorkCaseContent(item, locale, getWorkGroupText(source.group, locale))
  const access = getCaseAccess(source, locale, c)
  const screenshot = access.screenOnly ? access.href : source.screenshot
  const headline = zh ? source.headline : item.summary
  const nature = c.natures[source.nature === "client" ? 0 : source.nature === "product" ? 1 : 2]
  const technical = [...new Set(source.integrations)]
  const description = zh ? source.answer : content.outcome
  return (
    <SiteLayout>
      <Seo
        page={{
          path: source.caseUrl,
          title: `${headline}｜${item.shortTitle}｜Qingyu Web`,
          description,
          image: `/og/cases/${source.slug}.png?v=20261018-v2`,
          imageWidth: 1200,
          imageHeight: 630,
          imageAlt: `${headline} ${c.screen}`,
          localizedCopy: true,
          structuredData: {
            "@context": "https://schema.org",
            "@type": "CreativeWork",
            name: headline,
            description,
            url: `https://www.qingyuweb.com${source.caseUrl}`,
            creator: { "@type": "Organization", name: "Qingyu Web" },
            genre: nature,
          },
        }}
      />
      <main className="qy-page qy-case">
        <header className="qy-wrap qy-case-hero">
          <Link className="qy-text-link" to={workLink("/works", locale)}>
            ← {c.back}
          </Link>
          <div className="qy-case-top">
            <div>
              <p className="qy-kicker">01 / {c.caseSections[0]}</p>
              <h1>{headline}</h1>
              <p className="qy-case-title-meta">
                {item.shortTitle} · {nature}
              </p>
              <p className="qy-lead" style={{ marginTop: 20 }}>
                {description}
              </p>
            </div>
            <aside className="qy-case-aside">
              <p className="qy-meta">
                {access.status}
              </p>
              <a
                className="qy-button"
                href={access.href}
                data-track={access.screenOnly ? "screenshot" : "demo"}
                data-placement="case_hero"
              >
                {access.action}
                <span aria-hidden="true">↗</span>
              </a>
              {watch && (
                <p style={{ marginTop: 20 }}>
                  <button type="button" className="qy-text-link qy-watch" onClick={() => {
                    player.current.showModal()
                    clip.current.currentTime = 0
                    clip.current.play().catch(() => {}) // Native controls remain available if playback is blocked.
                  }}>{watch}</button>
                </p>
              )}
              {access.sample && (
                <p style={{ marginTop: 20 }}>
                  <a className="qy-text-link" href={`${source.demoPath}?lang=${locale}`}>{access.sample} ↗</a>
                </p>
              )}
              {access.clientSite && (
                <p style={{ marginTop: 20 }}>
                  <a className="qy-text-link" href={source.clientSite} rel="noreferrer">{access.clientSite} ↗</a>
                </p>
              )}
            </aside>
          </div>
        </header>
        <div className="qy-wrap">
          <section className="qy-case-section">
            <div>
              <p className="qy-kicker" aria-hidden="true">02</p>
              <h2>{c.caseSections[1]}</h2>
            </div>
            <div>
              <p className="qy-case-text">{zh ? source.question : content.problem}</p>
              <p>{content.context}</p>
            </div>
          </section>
          <section className="qy-case-section">
            <div>
              <p className="qy-kicker" aria-hidden="true">03</p>
              <h2>{c.caseSections[2]}</h2>
            </div>
            <div>
              <p className="qy-case-text">{content.approach ?? description}</p>
            </div>
          </section>
          <section className="qy-case-section">
            <div>
              <p className="qy-kicker" aria-hidden="true">04</p>
              <h2>{c.caseSections[3]}</h2>
            </div>
            <ol className="qy-case-flow">
              {content.steps.map((step, i) => (
                <li key={step}>
                  <span>0{i + 1}</span>
                  <p>{step}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <section className="qy-case-gallery">
          <div className="qy-wrap">
            <SectionIntro label="05" title={c.caseSections[4]} />
            <figure>
              <button
                type="button"
                className="qy-screenshot-button"
                aria-label={c.inspect}
                onClick={() => dialog.current?.showModal()}
              >
                <img
                  src={screenshot}
                  alt={`${headline} ${c.screen}`}
                  width="1200"
                  height="800"
                  loading="lazy"
                  decoding="async"
                />
              </button>
              <figcaption>
                <span>{access.caption}</span>
                <span>{c.inspect} ↗</span>
              </figcaption>
            </figure>
          </div>
        </section>
        <div className="qy-wrap">
          <section className="qy-case-section">
            <div>
              <p className="qy-kicker" aria-hidden="true">06</p>
              <h2>{access.deliverables ?? c.caseSections[5]}</h2>
            </div>
            <ul className="qy-case-features">
              {content.scope.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </section>
          <section className="qy-case-section">
            <div>
              <p className="qy-kicker" aria-hidden="true">07</p>
              <h2>{c.caseSections[6]}</h2>
            </div>
            <div>
              <p className="qy-case-text">{zh ? source.effect : content.check ?? content.outcome}</p>
              <p>{access.screenOnly ? access.status : zh ? content.check : content.evidence}</p>
              <a className="qy-text-link" style={{ marginTop: 20 }} href={access.href}>
                {access.screenOnly ? c.inspect : c.evidence} ↗
              </a>
            </div>
          </section>
          <section className="qy-case-section">
            <div>
              <p className="qy-kicker" aria-hidden="true">08</p>
              <h2>{c.caseSections[7]}</h2>
            </div>
            <details className="qy-technical">
              <summary>{c.caseSections[7]}</summary>
              <p>{c.technicalIntro}</p>
              <p>{content.responsibility}</p>
              {access.credit && <p>{access.credit}</p>}
              <div>
                {technical.map((tech) => (
                  <code key={tech}>{tech}</code>
                ))}
              </div>
            </details>
          </section>
        </div>
        <StudioCta caseSlug={source.slug} />
        {watch && (
          <dialog ref={player} className="qy-screenshot-dialog" aria-label={watch} onClose={() => clip.current?.pause()}>
            <form method="dialog">
              <button>{c.close} ×</button>
            </form>
            <video ref={clip} controls playsInline muted preload="none" aria-label={watch} src="/studio/work/quoteflow.mp4">
              <track kind="captions" label="English" srcLang="en" src="/studio/work/quoteflow.en.vtt" default />
            </video>
          </dialog>
        )}
        <dialog ref={dialog} className="qy-screenshot-dialog" aria-label={c.inspect}>
          <form method="dialog">
            <button>{c.close} ×</button>
          </form>
          <img src={screenshot} alt={`${headline} ${c.screen}`} width="1200" height="800" />
        </dialog>
      </main>
    </SiteLayout>
  )
}
