import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { readFileSync, writeFileSync } from 'node:fs'
const { version, productName } = JSON.parse(readFileSync('package.json', 'utf8'))
const guide = readFileSync('docs/使用手册.md', 'utf8')
const logo =
  'data:image/svg+xml;base64,' +
  readFileSync('src/brand/AI-Development-Workspace-Icon.svg').toString('base64')
const sections = guide.split(/^## /m)
const foreword = sections.shift().trim().split('\n\n').at(-1)
const entries = sections.map((item, i) => {
  const [heading, ...lines] = item.split('\n')
  const label = heading.slice(3)
  const body = renderToStaticMarkup(
    h(
      Markdown,
      {
        skipHtml: true,
        remarkPlugins: [remarkGfm],
        components: {
          img: ({ src, alt }) => {
            const name = decodeURIComponent(src)
            if (!/^操作图\/[\w-]+\.png$/.test(name)) throw Error(name)
            const data = readFileSync('docs/' + name).toString('base64')
            return h(
              'button',
              { className: 'zoom', 'aria-label': '查看大图 ' + alt },
              h('img', { src: 'data:image/png;base64,' + data, alt, loading: 'lazy' }),
              h('span', {}, alt),
            )
          },
          pre: ({ children }) =>
            h(
              'div',
              { className: 'sample' },
              h('button', { className: 'copy' }, '复制'),
              h('pre', {}, children),
            ),
          table: ({ children }) => h('div', { className: 'table' }, h('table', {}, children)),
        },
      },
      lines.join('\n'),
    ),
  )
  const id = String(i + 1).padStart(2, '0')
  return { id, label, body }
})
const nav = entries.map((p) => `<a href="#s${p.id}"><span>${p.id}</span>${p.label}</a>`).join('')
const book = entries
  .map((p) => `<section id="s${p.id}"><h2><span>${p.id}</span>${p.label}</h2>${p.body}</section>`)
  .join('')
writeFileSync(
  'docs/操作手册.html',
  `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>AI Development Workspace · 项目创建与开发操作手册</title><link rel="icon" href="${logo}">
<style>
*{box-sizing:border-box}html{scroll-padding-top:22px}body{margin:0;font:16px/1.9 "Segoe UI","Microsoft YaHei",sans-serif;color:#22293e;background:#f5f6fa;overflow-wrap:anywhere}a{color:#5447cd;text-decoration:none}button{cursor:pointer;font:inherit;color:inherit;border:0;background:none}a:focus-visible,button:focus-visible{outline:3px solid #846ff6;outline-offset:2px}
body>div{max-width:1320px;margin:auto;display:grid;grid-template-columns:282px minmax(0,1fr);gap:42px;padding:0 30px}
aside{position:sticky;top:0;height:100vh;overflow:auto;padding:29px 3px 20px}
aside strong{display:flex;align-items:center;gap:11px;font-size:20px;letter-spacing:-.6px}aside img{width:41px;height:41px}nav{display:grid;gap:5px;margin-top:28px}nav a,aside button{padding:8px 12px;display:flex;gap:14px;align-items:center;font-size:14px;color:#454d68;border-radius:9px}nav span{font:13px Consolas,monospace;color:#697490}nav a.active,nav a:hover{background:#e7e5ff;color:#483bb7}aside button{margin-top:24px;border:1px solid #c2c7da;background:white;padding:7px 14px}
main{min-width:0}header{background:#29233c;color:white;padding:38px 44px 42px;border-radius:20px;margin:30px 0 22px}
header small{color:#d6c6ff;font-size:14px}h1{font-size:clamp(25px,3vw,37px);line-height:1.35;margin:12px 0 15px;letter-spacing:-.7px}header p{color:#e8e6f8;margin:0}
section{background:white;border:1px solid #e3e6ef;border-radius:18px;padding:34px clamp(22px,3vw,46px);margin-bottom:22px}
h2{display:flex;align-items:baseline;gap:14px;font-size:24px;line-height:1.45;margin:0 0 21px}h2 span{font-size:17px;color:#5949c9}
h3{font-size:19px;margin:29px 0 8px}ol,ul{padding-left:23px}li{margin-bottom:11px}li::marker{color:#5244ba;font-weight:bold}
code{font:14px/1.7 Consolas,"Microsoft YaHei",monospace;color:#4c40ac;background:#f1f0fa;border-radius:5px;padding:2px 4px;white-space:pre-wrap}
.table{overflow:auto;margin:20px 0}table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.8}th,td{vertical-align:top;text-align:left;border-bottom:1px solid #e8e9f1;padding:11px 12px}th{background:#f3f4fb}td:first-child{min-width:106px;font-weight:600}td code{font-size:13px}
.sample{background:#f5f5fb;padding:18px 20px;border-radius:12px;margin:15px 0}.sample pre{margin:0;white-space:pre-wrap}.sample code{padding:0;background:none;color:#242949}.copy{float:right;color:#4d40c0;padding:2px 12px;background:white;border-radius:6px;font-size:13px;margin-left:10px}
.zoom{display:block;width:100%;padding:0;border-radius:10px;margin:20px 0;cursor:zoom-in}.zoom img{display:block;width:100%;height:auto;border:1px solid #dfe2ef;border-radius:10px}.zoom span{display:block;font-size:13px;color:#636d86;margin-top:7px}
dialog{width:95vw;max-width:1550px;border:0;border-radius:13px;padding:10px}dialog::backdrop{background:#15152ee0}dialog button{float:right;margin-bottom:5px}dialog img{display:block;width:100%}
footer{margin-bottom:30px;color:#687087;font-size:14px}
@media(max-width:960px){body>div{display:block;padding:0 16px}aside{position:static;padding:16px 0 0;height:auto}nav{grid-template-columns:1fr 1fr;gap:2px;margin-top:16px}nav a{padding:5px;gap:6px;font-size:13px}header{margin:14px 0;padding:25px}aside button{margin-top:11px}section{padding:24px 17px}body{font-size:15px}}
@media print{body>div{display:block;padding:0}body{font-size:11pt;background:white;color:#151515;line-height:1.55}aside,dialog,.copy,footer{display:none!important}section{border:0;margin:0;padding:10px 0;break-before:page}section:first-of-type{break-before:auto}header{color:#151515;background:white;margin:0;padding:0}header p,header small{color:#34384d}h2,h3{break-after:avoid}tr,.zoom,.sample{break-inside:avoid}.zoom img{max-height:48vh;object-fit:contain}.table{overflow:visible}th,td{padding:5px 7px;font-size:10pt}@page{size:A4;margin:16mm}}
</style></head>
<body><div><aside><strong><img src="${logo}" alt="">AI Workspace</strong><nav aria-label="手册章节">${nav}</nav><button id="print">打印或保存为 PDF</button></aside>
<main><header><small>${productName} / Windows x64 · v${version}</small><h1>项目创建与开发操作手册</h1><p>${foreword}</p></header>${book}<footer>AI Development Workspace · 本机工作流程 <a href="#">返回顶部</a></footer></main></div>
<dialog aria-label="查看大图"><button id="close">关闭</button><img alt="界面大图"></dialog>
<script>
const popup=document.querySelector('dialog')
for(const b of document.querySelectorAll('.zoom'))b.addEventListener('click',()=>{popup.querySelector('img').src=b.querySelector('img').src;popup.showModal()})
popup.addEventListener('click',()=>popup.close())
document.querySelector('#print').onclick=()=>window.print()
window.onbeforeprint=()=>document.querySelectorAll('.zoom img').forEach(x=>x.loading='eager')
document.querySelectorAll('.copy').forEach(btn=>btn.onclick=async()=>{const text=btn.nextElementSibling.innerText;try{await navigator.clipboard.writeText(text);btn.textContent='已复制'}catch{const r=document.createRange();r.selectNodeContents(btn.nextElementSibling);const s=window.getSelection();s.removeAllRanges();s.addRange(r);btn.textContent='请按 Ctrl+C'}setTimeout(()=>btn.textContent='复制',2200)})
const chapters=[...document.querySelectorAll('main section')],links=[...document.querySelectorAll('nav a')]
function selected(){const index=Math.max(0,chapters.findLastIndex(x=>x.getBoundingClientRect().top<=150));links.forEach((a,i)=>a.classList.toggle('active',i===index))}
addEventListener('scroll',selected,{passive:true});selected()
</script></body></html>`,
)
console.log('离线手册', entries.length, '章')
