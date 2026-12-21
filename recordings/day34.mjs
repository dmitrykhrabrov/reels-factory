import { connectPage, sleep } from './lib.mjs';
import { Director, OUT } from './director.mjs';

const page = await connectPage(9570);
await page.send('Page.enable'); await page.send('Runtime.enable');
await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await page.send('Page.navigate', { url: 'https://reelsfactory.space/' });
await sleep(2800);

if (!(await page.evaluate("!!sessionStorage.getItem('reels.access_token')"))) {
  throw new Error('no owner session in browser');
}

const dir = new Director(page, { frameDir: OUT + '/frames-day34', label: 'day34' });
await dir.init();

const topic = 'Почему отдых — часть работы (день 34, ' + String(Date.now()).slice(-4) + ')';
const jobs = async () => page.evaluate(`(async()=>{const t=sessionStorage.getItem('reels.access_token'); const r=await fetch('/api/v1/jobs?limit=20',{headers:{authorization:'Bearer '+t}}); const j=await r.json(); return j.items||[];})()`);
const eventsOf = async (jobId) => page.evaluate(`(async()=>{const t=sessionStorage.getItem('reels.access_token'); const r=await fetch('/api/v1/jobs/'+${JSON.stringify(jobId)}+'/events',{headers:{authorization:'Bearer '+t}}); const j=await r.json(); return j.items||[];})()`);
const openDetails = async () => page.evaluate("(()=>{document.querySelectorAll('details').forEach(d=>d.open=true);})()");

async function waitCacheHit(jobId, timeout = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const events = await eventsOf(jobId);
    const hit = events.find((e) => e.event === 'ai.cache.hit');
    if (hit) return { events, hit };
    await sleep(1000);
  }
  throw new Error('cache hit not found for ' + jobId);
}

try {
  await dir.cap('Day 34 — надёжность и стоимость под нагрузкой · 21.12.2026 · commit 58abd00', 2800);
  await dir.overlay(); await dir.hideEmail();
  await sleep(500);
  await dir.cap('Выбор шаблона: только активные llm_tools; legacy-шаблоны скрыты', 2400);
  await dir.clickText('Цитата с подбором фото (LLM tool-поиск)', { selector: 'label', exact: false });
  await dir.type('#job-topic', topic);
  await dir.cap('Тема: «' + topic + '» — два одинаковых job для проверки кэша', 1900);

  await dir.clickText('Создать job');
  await dir.waitFor("[...document.querySelectorAll('h2')].some(e=>e.textContent.trim()==='Job')", 20000);
  await dir.cap('Job A создан: POST /v1/jobs → 202, страница не ждёт модель', 1500);
  await dir.waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Выбрать идею')", 180000);
  await dir.overlay(); await dir.hideEmail(); await openDetails();
  await dir.cap('Job A: модель deepseek-v4-pro, токены и стоимость в параметрах job', 2800);
  let list = await jobs();
  const jobA = list.find((j) => j.topic === topic);
  if (!jobA) throw new Error('Job A not found');
  console.log('jobA', jobA.id, jobA.status);

  await dir.clickText('Выбрать идею');
  await dir.waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Выбрать сценарий')", 180000);
  await dir.overlay(); await dir.hideEmail(); await openDetails();
  await dir.cap('Сценарий готов: script уходит на дорогую модель, job ждёт выбора', 2200);

  await dir.clickText('Генерация');
  await sleep(1800);
  await dir.clickText('Цитата с подбором фото (LLM tool-поиск)', { selector: 'label', exact: false });
  await dir.type('#job-topic', topic);
  await dir.cap('Job B: та же тема, тот же шаблон, те же настройки', 1800);
  await dir.clickText('Создать job');
  await dir.waitFor("[...document.querySelectorAll('h2')].some(e=>e.textContent.trim()==='Job')", 20000);
  await dir.waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Выбрать идею')", 120000);
  await dir.overlay(); await dir.hideEmail(); await openDetails();
  list = await jobs();
  const withTopic = list.filter((j) => j.topic === topic).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const jobB = withTopic.find((j) => j.id !== jobA.id);
  if (!jobB) throw new Error('Job B not found');
  console.log('jobB', jobB.id, jobB.status);

  const { events, hit } = await waitCacheHit(jobB.id);
  const rows = events
    .filter((e) => ['ai.cache.hit', 'ai.response', 'ai.request'].includes(e.event))
    .map((e) => `<tr><td>${e.event}</td><td>${e.stage ?? ''}</td><td>${e.model ?? ''}</td><td>${e.cost_usd ?? ''}</td></tr>`)
    .join('');
  await page.evaluate(`(()=>{
    const old=document.getElementById('__cachepanel'); if(old) old.remove();
    const d=document.createElement('div'); d.id='__cachepanel';
    d.style.cssText='position:fixed;right:24px;bottom:24px;z-index:2147483647;background:#10151c;color:#fff;padding:18px 22px;border-radius:12px;font:15px/1.5 monospace;box-shadow:0 6px 28px rgba(0,0,0,.55);max-width:760px;border:1px solid #3a4a60';
    d.innerHTML='<b>События Job B — /v1/jobs/:id/events</b><table style="margin-top:10px;border-collapse:collapse;width:100%"><thead><tr><th align="left">event</th><th align="left">stage</th><th align="left">model</th><th align="left">cost_usd</th></tr></thead><tbody>${rows}</tbody></table>';
    document.body.appendChild(d);
  })()`);
  await dir.cap('Job B: идея взята из кэша — ai.cache.hit, стоимость 0, провайдер не вызван', 3600);
  await page.evaluate("(()=>{const d=document.getElementById('__cachepanel'); if(d) d.remove();})()");

  await dir.clickText('Мониторинг');
  await sleep(3500);
  await dir.overlay(); await dir.hideEmail();
  await dir.cap('Мониторинг: сводка за период — расход, ошибки, ретраи', 2500);
  await dir.scrollTo(2500, 1400);
  await dir.cap('Запросы per-request: ищем job A и его вызовы модели', 1600);
  const clicked = await page.evaluate(`(()=>{
    const rows=[...document.querySelectorAll('table.data-table tbody tr')];
    const tr=rows.find(r=>r.textContent.includes(${JSON.stringify(jobA.id)}));
    if(!tr) return false;
    const b=tr.querySelector('button'); if(!b) return false; b.click(); return true;
  })()`);
  if (!clicked) {
    await dir.scrollBy(700, 1200);
    const clicked2 = await page.evaluate(`(()=>{
      const rows=[...document.querySelectorAll('table.data-table tbody tr')];
      const tr=rows.find(r=>r.textContent.includes(${JSON.stringify(jobA.id)}));
      if(!tr) return false;
      const b=tr.querySelector('button'); if(!b) return false; b.click(); return true;
    })()`);
    if (!clicked2) throw new Error('job A row not found in monitoring requests');
  }
  await sleep(2500);
  await dir.cap('Job A: idea → deepseek-flash, script → deepseek-v4-pro, стоимость по фактической модели', 4200);
  await dir.scrollBy(500, 1400);
  await dir.cap('Дневной бюджет: расход и лимит в одном месте', 2200);

  await dir.clickText('Генерация');
  await sleep(1600);
  await page.evaluate(`(async()=>{const t=sessionStorage.getItem('reels.access_token'); const results=[]; for(let i=0;i<22;i++){ try{ const r=await fetch('/api/v1/jobs',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+t,'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({topic:'rate-limit-demo',template_id:'00000000-0000-4000-8000-000000000999'})}); results.push(r.status); if(r.status===429){ break; } }catch(e){ results.push('err'); } } window.__rl=results; })()`);
  await sleep(1500);
  await dir.clickText('Цитата с подбором фото (LLM tool-поиск)', { selector: 'label', exact: false });
  await dir.type('#job-topic', 'Проверка лимита запросов ' + String(Date.now()).slice(-4));
  await dir.cap('Лимит на пользователя: 20 AI-запросов в минуту', 1800);
  await dir.clickText('Создать job');
  await respWait();
  await dir.cap('429 RATE_LIMITED: понятный текст, Retry-After и trace_id; задача не создана', 3600);

  await dir.clickText('Генерация');
  await sleep(1200);
  await dir.overlay(); await dir.hideEmail();
  await dir.cap('День 34: кэш, роутинг pro/flash, лимит и бюджет, очередь и понятные ошибки. Тесты: unit 220/220, integration 114/114', 3600);

  const res = await dir.stop();
  console.log('DONE', JSON.stringify(res), 'cacheHit', JSON.stringify(hit));
} catch (e) {
  console.log('FAILED at', dir.now(), 'ms:', e.message);
  try { const res = await dir.stop(); console.log('partial', JSON.stringify(res)); } catch {}
  process.exitCode = 1;
}

async function respWait() {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const txt = await page.evaluate('document.body.innerText');
    if (txt.includes('Слишком много AI-запросов') || txt.includes('RATE_LIMITED')) return;
    await sleep(500);
  }
  throw new Error('rate limit error not shown');
}

page.close();
