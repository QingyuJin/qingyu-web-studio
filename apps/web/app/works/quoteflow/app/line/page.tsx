import Replay from "./replay";

export const metadata = { title: "LINE × QuoteFlow · 事件回放" };

export default async function Page({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  return <Replay english={(await searchParams).lang === "en"} />;
}
