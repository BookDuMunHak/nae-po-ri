import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile, mkdir, cp, rm, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { marked } from 'marked';
import { parse } from 'yaml';

const config = JSON.parse(await readFile('journal.json', 'utf8'));
const { origin, basePath, languages, topics, imprint } = config;
const langCodes = Object.keys(languages);
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
if (!/^https?:\/\/[^/]+$/.test(origin) || (basePath && !/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(basePath))) {
  throw new Error('Check origin and basePath in journal.json');
}
if (new Set(topics.map(topic => topic.id)).size !== topics.length || topics.some(topic => !slug.test(topic.id))) {
  throw new Error('Topic IDs must be unique URL slugs');
}
const output = join('dist', basePath);
const home = lang => lang === 'ko' ? '/' : '/en/';
const route = (lang, suffix = '') => home(lang) + suffix;
const url = path => basePath + path;
const absolute = path => origin + url(path);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const rssEscape = value => escape(value).replaceAll('&#39;', '&apos;');
const strings = {
  ko: {
    home: '홈', archive: '저술 아카이브', topics: '주제별 저술 아카이브', about: '홈페이지 소개',
    column: '칼럼', read: '전문 읽기', latest: '최신 저술', related: '관련 저술', skip: '본문으로 건너뛰기',
    empty: '아직 등록된 저술이 없습니다.', excerpt: '전문은 준비 중입니다. 아래는 칼럼의 도입부입니다.',
    otherPending: 'English edition', search: '제목 또는 주제 검색', allYears: '전체 연도', year: '연도',
    noResults: '검색 조건에 맞는 저술이 없습니다.', clear: '검색 지우기', searchButton: '검색', back: '저술 목록으로 돌아가기'
  },
  en: {
    home: 'Home', archive: 'Archive', topics: 'Browse by topic', about: 'About the journal',
    column: 'Column', read: 'Read the article', latest: 'Latest writing', related: 'Related writing', skip: 'Skip to content',
    empty: 'There are no articles in this section yet.', excerpt: 'The full article is forthcoming. The introduction appears below.',
    otherPending: '한국어판', search: 'Search by title or topic', allYears: 'All years', year: 'Year',
    noResults: 'No articles match your search.', clear: 'Clear search', searchButton: 'Search', back: 'Back to the archive'
  }
};
const articles = [];
for (const lang of langCodes) {
  const folder = join('manuscripts', lang);
  for (const file of (await readdir(folder)).filter(name => name.endsWith('.md'))) {
    const id = file.slice(0, -3);
    const source = await readFile(join(folder, file), 'utf8');
    const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (!match || !slug.test(id)) throw new Error(`Invalid manuscript filename or header: ${folder}/${file}`);
    const entry = parse(match[1]);
    const topic = topics.find(item => item.id === entry?.topic);
    const date = new Date(entry?.date);
    if (!topic || typeof entry.title !== 'string' || !entry.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
      Number.isNaN(+date) || date.toISOString().slice(0, 10) !== entry.date ||
      !['excerpt', 'published', 'draft'].includes(entry.status) || !match[2].trim()) {
      throw new Error(`Check title, date, topic, status and body in ${folder}/${file}`);
    }
    if (entry.image) {
      if (!/^assets\/images\/[a-z0-9/_.-]+$/i.test(entry.image) || entry.image.includes('..') || !entry.imageAlt?.trim()) {
        throw new Error(`Check image and imageAlt in ${folder}/${file}`);
      }
      await access(entry.image);
    }
    if (entry.status === 'draft') continue;
    const path = route(lang, `articles/${id}/`);
    const body = marked.parse(match[2], { gfm: true });
    const description = entry.summary || entry.subtitle || entry.title;
    const revision = createHash('sha256').update(source).digest('hex').slice(0, 12);
    articles.push({ ...entry, id, lang, topic, path, body, description, revision });
  }
}
articles.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
for (const lang of langCodes) {
  if (config.featured[lang] && !articles.some(item => item.lang === lang && item.id === config.featured[lang])) {
    throw new Error(`Featured article for ${lang} does not exist or is a draft`);
  }
}

const otherLanguage = lang => lang === 'ko' ? 'en' : 'ko';
const dateLabel = (date, lang) => lang === 'ko' ? date.replaceAll('-', '.') :
  new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date));
const dateHtml = article => `<time datetime="${article.date}">${dateLabel(article.date, article.lang)}</time>`;
const archives = lang => route(lang, 'archive/');
const topicPath = (lang, topic) => route(lang, `topics/${topic.id}/`);
const alternate = article => articles.find(item => item.id === article.id && item.lang !== article.lang);
const articleRevisions = new Map(articles.map(article => [article.path, article.revision]));
const anchor = (path, label, extra = '') => {
  const revision = articleRevisions.get(path);
  const href = revision ? `${url(path)}?v=${revision}` : url(path);
  return `<a href="${escape(href)}"${extra}>${escape(label)}</a>`;
};
const articleType = article => article.status === 'published' ? 'article' : 'website';
const sitemap = [];

function frame({ lang, path, alt, title, description, image, imageAlt, active, main, article }) {
  const t = strings[lang];
  const site = languages[lang];
  const other = otherLanguage(lang);
  const displayTitle = title ? `${title} | ${site.title}` : site.title;
  const langLink = (code, label, languagePath) => anchor(languagePath, label,
    ` lang="${code}" hreflang="${code}"${code === lang ? ' aria-current="page"' : ''}`);
  const menu = [[home(lang), t.home, 'home'],
    ...topics.map(topic => [topicPath(lang, topic), (lang === 'ko' ? topic.menuKo : topic.menuEn) || topic[lang], topic.id]),
    [archives(lang), t.archive, 'archive']];
  const feed = route(lang, 'feed.xml');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${config.allowSearchIndexing === true ? '' : '<meta name="robots" content="noindex, follow">'}
<title>${escape(displayTitle)}</title>
<meta name="description" content="${escape(description || site.description)}">
<link rel="canonical" href="${escape(absolute(path))}">
${alt ? [[lang, path], [other, alt]].map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${escape(absolute(href))}">`).join('\n') : ''}
<link rel="alternate" type="application/rss+xml" title="${escape(site.title)}" href="${url(feed)}">
<meta property="og:type" content="${article ? articleType(article) : 'website'}">
<meta property="og:locale" content="${lang === 'ko' ? 'ko_KR' : 'en_US'}">
<meta property="og:title" content="${escape(title || site.title)}">
<meta property="og:description" content="${escape(description || site.description)}">
<meta property="og:url" content="${escape(absolute(path))}">
<meta property="og:site_name" content="${escape(site.title)}">
${image ? `<meta property="og:image" content="${escape(absolute('/' + image))}">
<meta property="og:image:alt" content="${escape(imageAlt)}">
<meta name="twitter:card" content="summary_large_image">` : ''}
${article?.status === 'published' ? `<meta property="article:published_time" content="${article.date}T00:00:00+09:00">` : ''}
<link rel="stylesheet" href="${url('/assets/journal.css')}">
</head>
<body>
<a class="skip" href="#content">${t.skip}</a>
<header class="site-header shell">
  <div class="utility">
    <span class="journal-label" lang="en">INDEPENDENT JOURNAL</span>
    <nav class="languages" aria-label="${lang === 'ko' ? '언어' : 'Language'}">
      ${langLink('ko', '한국어', lang === 'ko' ? path : alt || home('ko'))}
      <span aria-hidden="true"></span>
      ${langLink('en', 'EN', lang === 'en' ? path : alt || home('en'))}
    </nav>
  </div>
  <div class="masthead${article ? ' compact' : ''}">
    ${anchor(home(lang), site.title, ' class="masthead-title"')}
    <p class="masthead-other" lang="${other}">${escape(languages[other].title)}</p>
    <p class="masthead-subtitle">${escape(site.subtitle)}</p>
  </div>
  <nav class="menu" aria-label="${lang === 'ko' ? '주 메뉴' : 'Main menu'}">
    ${menu.map(([href, label, key]) => anchor(href, label, key === active ? ' aria-current="page"' : '')).join('')}
  </nav>
</header>
<main id="content" class="shell">${main}</main>
<footer class="site-footer">
  <div class="shell footer-content">
    <div><p class="footer-brand" lang="en">${escape(imprint)} <span>· Independent Journal</span></p>
    <p class="copyright">© ${Math.max(2026, ...articles.map(item => Number(item.date.slice(0, 4))))} ${escape(imprint)}</p></div>
    <nav aria-label="${lang === 'ko' ? '하단 메뉴' : 'Footer menu'}">
      ${anchor(route(lang, 'about/'), t.about)}
      ${anchor(archives(lang), t.archive)}
      ${anchor(feed, 'RSS')}
      <span>${langLink('ko', '한국어', home('ko'))} / ${langLink('en', 'English', home('en'))}</span>
    </nav>
  </div>
</footer>
</body>
</html>`;
}

function imageMarkup(article) {
  return article.image ? `<img class="cover" src="${escape(url('/' + article.image))}" alt="${escape(article.imageAlt)}" fetchpriority="high">` : '';
}

function articleHeader(article, level, linked = false) {
  const { lang, topic, title, subtitle } = article;
  const t = strings[lang];
  const translation = alternate(article);
  const other = otherLanguage(lang);
  const editionLabel = lang === 'ko' ? 'English edition' : '한국어판';
  const edition = translation ? anchor(translation.path, editionLabel, ` lang="${other}" hreflang="${other}"`) :
    article.status === 'excerpt' && lang === 'ko' ? `<span lang="en">${t.otherPending} </span> <small>(준비 중)</small>` : '';
  return `<header class="article-header">
    <p class="eyebrow">${anchor(topicPath(lang, topic), topic.en, ' lang="en"')}</p>
    <h${level}>${linked ? anchor(article.path, title) : escape(title)}</h${level}>
    ${subtitle ? `<p class="article-subtitle">${escape(subtitle)}</p>` : ''}
    <p class="metadata">${dateHtml(article)} <span aria-hidden="true">·</span> ${t.column}${edition ? ` <span aria-hidden="true">·</span> ${edition}` : ''}</p>
  </header>`;
}

function entryList(items, lang) {
  const t = strings[lang];
  if (!items.length) return `<p class="empty">${t.empty}</p>`;
  return `<ul class="entries">${items.map(item => `<li class="entry" data-entry data-year="${item.date.slice(0, 4)}">
      ${dateHtml(item)}<div><p class="entry-topic">${escape(item.topic[lang])}</p>
      <h3>${anchor(item.path, item.title)}</h3>
      ${item.subtitle ? `<p>${escape(item.subtitle)}</p>` : ''}</div>
    </li>`).join('')}</ul>`;
}

function archiveBody(items, lang, title) {
  const t = strings[lang];
  const years = [...new Set(items.map(item => item.date.slice(0, 4)))];
  return `<section class="index-page">
    <h1>${escape(title)}</h1>
    ${items.length ? `<form class="filters" id="filters" hidden role="search">
      <div><label for="query">${t.search}</label><input id="query" name="q" type="search"></div>
      <div><label for="year">${t.year}</label><select id="year" name="year"><option value="">${t.allYears}</option>
      ${years.map(year => `<option>${year}</option>`).join('')}</select></div>
      <button type="submit">${t.searchButton}</button><button type="reset">${t.clear}</button>
    </form>
    <p id="no-results" role="status" hidden>${t.noResults}</p>
    ${years.map(year => `<section class="year-group" data-year-group><h2>${year}</h2>
      ${entryList(items.filter(item => item.date.startsWith(year)), lang)}</section>`).join('')}
    <script src="${url('/assets/archive.js')}" defer></script>` : entryList(items, lang)}
  </section>`;
}

async function write(path, content) {
  const target = join(output, path.endsWith('/') ? path + 'index.html' : path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

async function page(options) {
  await write(options.path, frame(options));
  sitemap.push(options);
}

await rm('dist', { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp('assets', join(output, 'assets'), { recursive: true });
const fontSource = 'node_modules/@fontsource-variable/noto-serif-kr';
const fontOutput = join(output, 'assets/fonts');
await cp(join(fontSource, 'files'), join(fontOutput, 'files'), { recursive: true });
await cp(join(fontSource, 'index.css'), join(fontOutput, 'noto-serif-kr.css'));
await cp(join(fontSource, 'LICENSE'), join(fontOutput, 'LICENSE'));
await write('/.nojekyll', '');
for (const lang of langCodes) {
  const other = otherLanguage(lang);
  const t = strings[lang];
  const items = articles.filter(item => item.lang === lang);
  const featured = items.find(item => item.id === config.featured[lang]) || items[0];
  const latest = items.filter(item => item !== featured).slice(0, 5);
  await page({
    lang, path: home(lang), alt: home(other), active: 'home', image: featured?.image, imageAlt: featured?.imageAlt,
    main: `${featured ? `<article class="feature">
      ${articleHeader(featured, 1, true)}
      ${imageMarkup(featured)}
      <div class="feature-copy">
        ${featured.status === 'excerpt' ? featured.body : featured.summary ? `<p>${escape(featured.summary)}</p>` : ''}
        ${anchor(featured.path, t.read + ' →', ' class="read-link"')}
      </div>
    </article>` : `<section class="empty-home"><h1>${t.latest}</h1>${entryList([], lang)}</section>`}
    <section class="topics-section">
      <h2 class="section-title">${t.topics}</h2>
      <div class="topic-grid">${topics.map(topic => `<a class="topic-card" href="${url(topicPath(lang, topic))}">
        <span class="topic-symbol ${['orbit', 'grid', 'horizon'].includes(topic.symbol) ? topic.symbol : 'orbit'}" aria-hidden="true"></span>
        <span class="topic-label"><strong>${escape(topic[lang])}</strong>${lang === 'ko' ? `<small lang="en">${escape(topic.en)}</small>` : ''}</span>
        <span class="topic-arrow" aria-hidden="true">↗</span>
      </a>`).join('')}</div>
    </section>
    ${latest.length ? `<section class="latest-section"><h2 class="section-title">${t.latest}</h2>${entryList(latest, lang)}</section>` : ''}`
  });
  await page({ lang, path: archives(lang), alt: archives(other), active: 'archive', title: t.archive, main: archiveBody(items, lang, t.archive) });
  for (const topic of topics) {
    await page({ lang, path: topicPath(lang, topic), alt: topicPath(other, topic), active: topic.id,
      title: topic[lang], main: archiveBody(items.filter(item => item.topic.id === topic.id), lang, topic[lang]) });
  }
  await page({ lang, path: route(lang, 'about/'), alt: route(other, 'about/'), title: t.about,
    main: `<section class="index-page about-page prose"><h1>${t.about}</h1><p>${escape(languages[lang].description)}</p></section>` });
  for (const article of items) {
    const related = items.filter(item => item !== article && item.topic.id === article.topic.id).slice(0, 3);
    await page({
      lang, path: article.path, alt: alternate(article)?.path, title: article.title, description: article.description,
      image: article.image, imageAlt: article.imageAlt, article,
      main: `<article class="reading">${articleHeader(article, 1)}${imageMarkup(article)}
        <div class="prose">${article.status === 'excerpt' ? `<p class="publication-note">${t.excerpt}</p>` : ''}
        ${article.body}
        <p class="article-back">${anchor(topicPath(lang, article.topic), '← ' + t.back, ' class="read-link"')}</p>
        ${related.length ? `<section><h2>${t.related}</h2>${entryList(related, lang)}</section>` : ''}</div></article>`
    });
  }
  const site = languages[lang];
  await write(route(lang, 'feed.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${rssEscape(site.title)}</title><link>${rssEscape(absolute(home(lang)))}</link>
<description>${rssEscape(site.description)}</description><language>${lang}</language>
<atom:link href="${rssEscape(absolute(route(lang, 'feed.xml')))}" rel="self" type="application/rss+xml"/>
${items.slice(0, 30).map(item => `<item><title>${rssEscape(item.title)}</title><link>${rssEscape(absolute(item.path))}</link>
<guid>${rssEscape(absolute(item.path))}</guid><pubDate>${new Date(item.date + 'T00:00:00+09:00').toUTCString()}</pubDate>
<description>${rssEscape(item.description)}</description></item>`).join('\n')}
</channel></rss>`);
}
await write('/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemap.map(({ path }) => `<url><loc>${rssEscape(absolute(path))}</loc></url>`).join('\n')}
</urlset>`);
await write('/robots.txt', `User-agent: *\nAllow: /\n${config.allowSearchIndexing === true ? `Sitemap: ${absolute('/sitemap.xml')}\n` : ''}`);
console.log(`Built ${sitemap.length} pages and ${articles.length} manuscript editions in ${output}`);
