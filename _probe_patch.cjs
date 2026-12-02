(async () => {
  const r = await fetch(
    "https://www.leagueoflegends.com/en-us/news/tags/patch-notes/",
  );
  const t = await r.text();
  const hrefs = [...t.matchAll(/href="(\/en-us\/news\/[^"]*patch[^"]*)"/gi)]
    .map((x) => x[1])
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 12);
  console.log("hrefs", hrefs);
  const titles = [...t.matchAll(/Patch\s+(\d+\.\d+)\s+Notes/gi)]
    .map((x) => x[0])
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 8);
  console.log("titles", titles);
  // Try one article page for structure
  if (hrefs[0]) {
    const a = await fetch("https://www.leagueoflegends.com" + hrefs[0]);
    const html = await a.text();
    console.log("article status", a.status, "len", html.length);
    const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
    console.log("h1", h1?.[1]);
    const blurb = html.match(
      /property="og:description" content="([^"]+)"/i,
    );
    console.log("og", blurb?.[1]?.slice(0, 200));
  }
})().catch(console.error);
