// SignKit web signing page. Plain ES modules, no build step.
// Link: https://<host>/#<sessionId>.<signerSecret>.<keyB64url>  (the fragment never reaches any server)
import { attachmentName, effectiveValues, isFilled, isVisible, normName, validateRecipient } from './logic.js'

// Served by the sender's own SignKit app (through a Cloudflare tunnel); the API is same-origin.
const API = '/api'
const PDFJS_VERSION = '4.10.38'
const PDFJS = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.mjs`
const PDFJS_WORKER = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.mjs`
const MAX_ATTACH = 10 * 1024 * 1024
const SIG_FONTS = [
  { key: 'caveat', css: "'Caveat', cursive", label: 'Caveat' },
  { key: 'vibes', css: "'Great Vibes', cursive", label: 'Great Vibes' },
  { key: 'dancing', css: "'Dancing Script', cursive", label: 'Dancing Script' }
]

const app = document.getElementById('app')
const S = {
  id: '', secret: '', key: null, payload: null, me: null, env: null, pdfBytes: null, pdfHash: '',
  values: {}, adopted: {}, activeId: null, typedName: '', codeOk: false, pdfDoc: null, fieldEls: new Map(), busy: false
}

// ---------- helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'text') el.textContent = v
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)))
  return el
}
const $ = (sel, root = document) => root.querySelector(sel)
function mount(...nodes) { app.replaceChildren(...nodes); app.focus({ preventScroll: true }); window.scrollTo(0, 0) }
let toastTimer
function toast(msg, bad = false) {
  const t = document.getElementById('toast')
  t.textContent = msg
  t.className = 'toast show' + (bad ? ' bad' : '')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { t.className = 'toast' + (bad ? ' bad' : '') }, 3800)
}
const b64urlToBytes = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}
function b64ToBytes(s) {
  const b = atob(s)
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}
const hex = (buf) => Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('')
const sha256hex = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data))
const today = () => new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
const firstName = (n) => n.trim().split(/\s+/)[0] || n
const initialsOf = (n) => n.trim().split(/\s+/).map((w) => w[0]).join('').toUpperCase()

class RelayError extends Error { constructor(kind, msg) { super(msg); this.kind = kind } }

async function relay(method, path, body) {
  let res
  try {
    res = await fetch(API + path, {
      method, body, cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'x-sk-key': S.secret, ...(body ? { 'content-type': 'application/octet-stream' } : {}) }
    })
  } catch {
    throw new RelayError('network', 'We could not reach the sender’s computer. Check your internet connection, or try again a little later; the sender may be offline right now.')
  }
  if (res.ok) return res
  let msg = ''
  try { msg = (await res.json()).error || '' } catch { /* not json */ }
  if (res.status === 410) throw new RelayError('expired', msg || 'This signing link has expired or was cancelled by the sender.')
  if (res.status === 409) throw new RelayError('submitted', msg || 'A response has already been submitted with this link.')
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new RelayError('badlink', msg || 'This signing link is not valid.')
  if (res.status === 423 || res.status === 429) throw new RelayError('server', msg || 'Too many attempts. Please try again later.')
  if ([502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status)) throw new RelayError('network', 'The sender’s computer is offline right now. This link works while the sender has SignKit open; please try again a little later.')
  if (res.status === 413) throw new RelayError('toolarge', msg || 'Your response is too large. Try smaller attachments.')
  throw new RelayError('server', msg || `The secure server returned an error (${res.status}). Please try again.`)
}

async function aesKey(raw) { return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']) }
async function decrypt(blob) {
  const b = new Uint8Array(blob)
  if (b.length < 28) throw new Error('short')
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, S.key, b.slice(12)))
}
async function encrypt(plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, S.key, plain))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv); out.set(ct, 12)
  return out
}

/** Same salted hash format as the desktop app: 'sha256:<salt>:<hex sha256(salt + ":" + code.trim())>'. */
async function accessCodeMatches(stored, code) {
  const parts = stored.split(':')
  if (parts.length === 3) return parts[2] === (await sha256hex(parts[1] + ':' + code.trim()))
  return stored === 'sha256:' + (await sha256hex(code.trim()))
}

// ---------- screens ----------
function messageScreen(kind, title, text, retry) {
  const icon = { ok: '✓', bad: '!', info: 'i' }[kind] || 'i'
  mount(h('div', { class: 'narrow' }, h('div', { class: 'card', role: 'alert' },
    h('div', { class: 'icon-badge ' + (kind === 'ok' ? 'ok' : kind === 'bad' ? 'bad' : ''), 'aria-hidden': 'true' }, icon),
    h('h1', { text: title }),
    h('p', { class: 'muted', text }),
    retry ? h('div', { class: 'row', style: { 'margin-top': '16px' } }, h('button', { class: 'btn primary', onclick: retry }, 'Try again')) : null
  )), footer())
}
const footer = () => h('div', { class: 'foot' }, 'Secured with end-to-end encryption by SignKit. Your document is decrypted only in this browser.')

function showError(e) {
  const kind = e?.kind
  if (kind === 'expired') return messageScreen('bad', 'This link is no longer active', e.message + ' Contact the sender if you still need to sign.')
  if (kind === 'submitted') return messageScreen('ok', 'Already completed', 'A response was already submitted with this link. You will receive the completed copy by email once everyone has finished.')
  if (kind === 'badlink') return messageScreen('bad', 'This link does not work', 'The link may be incomplete or mistyped. Open it again from the email, or ask the sender to resend it.')
  if (kind === 'network') return messageScreen('bad', 'Connection problem', e.message, () => start())
  return messageScreen('bad', 'Something went wrong', e?.message || String(e), () => start())
}

async function start() {
  mount(h('div', { class: 'center' }, h('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading' }), h('p', { class: 'muted', text: 'Opening your document securely…' })))
  if (location.hash === '#test') return messageScreen('ok', 'Signing server is reachable', 'This page was served from the sender’s computer through a secure tunnel. Signing links will open here while SignKit is running.')
  const parts = location.hash.replace(/^#/, '').split('.')
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]{16,64}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{16,}$/.test(parts[1]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) {
    return messageScreen('bad', 'This link does not work', 'The signing link is incomplete. Open it again from the email; if you copied it, make sure you copied the whole link.')
  }
  if (!window.crypto?.subtle) return messageScreen('bad', 'Browser not supported', 'Please open this link in an up-to-date browser such as Chrome, Edge, Safari or Firefox.')
  S.id = parts[0]; S.secret = parts[1]
  try {
    S.key = await aesKey(b64urlToBytes(parts[2]))
    const res = await relay('GET', `/s/${S.id}/request`)
    let plain
    try { plain = await decrypt(await res.arrayBuffer()) } catch { throw new RelayError('badlink', 'decrypt') }
    const p = JSON.parse(new TextDecoder().decode(plain))
    if (p?.v !== 1 || !p.envelope || !p.recipientId || !p.pdfB64) throw new Error('This document uses a newer format. Ask the sender to update SignKit.')
    S.payload = p
    S.env = p.envelope
    S.me = S.env.recipients.find((r) => r.id === p.recipientId)
    if (!S.me) throw new Error('This link is not addressed to a recipient.')
    S.pdfBytes = b64ToBytes(p.pdfB64)
    S.pdfHash = await sha256hex(S.pdfBytes)
    if (S.env.originalHash && S.pdfHash !== S.env.originalHash) throw new Error('The document failed its integrity check. Ask the sender to resend it.')
    initValues()
    document.title = `${S.env.title} · SignKit`
    welcome()
  } catch (e) {
    showError(e)
  }
}

function initValues() {
  const me = S.me
  const v = {}
  for (const f of S.env.fields.filter((x) => x.recipientId === me.id)) {
    if (f.type === 'name') v[f.id] = me.name
    else if (f.type === 'email') v[f.id] = me.email
    else if (f.type === 'date') v[f.id] = today()
    else if (f.value && (f.type === 'text' || f.type === 'dropdown' || f.type === 'number' || f.type === 'radio')) v[f.id] = f.value
  }
  S.values = v
}

const verb = () => (S.me.role === 'approver' ? 'approve' : S.me.role === 'viewer' ? 'review' : 'sign')

function welcome() {
  const p = S.payload
  const sender = p.senderName || S.env.senderName || 'The sender'
  const consent = h('input', { type: 'checkbox', id: 'consent' })
  const cont = h('button', { class: 'btn primary lg block', disabled: true }, 'Continue')
  consent.addEventListener('change', () => { cont.disabled = !consent.checked })
  cont.addEventListener('click', () => (p.accessCodeHash && !S.codeOk ? codeScreen() : identityScreen()))
  const due = S.env.expiresAt ? new Date(S.env.expiresAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : ''
  mount(h('div', { class: 'narrow' }, h('div', { class: 'card' },
    h('div', { class: 'icon-badge', 'aria-hidden': 'true' }, '✎'),
    h('h1', { text: `${sender} sent you a document to ${verb() === 'sign' ? 'review and sign' : verb()}` }),
    h('div', { class: 'meta' },
      h('div', {}, h('span', { class: 'muted' }, 'Document: '), h('b', { text: S.env.title })),
      h('div', {}, h('span', { class: 'muted' }, 'From: '), `${sender}${p.senderEmail ? ` (${p.senderEmail})` : ''}`),
      h('div', {}, h('span', { class: 'muted' }, 'For: '), `${S.me.name}${S.me.email ? ` (${S.me.email})` : ''}`),
      due ? h('div', {}, h('span', { class: 'muted' }, 'Due: '), due) : null
    ),
    p.message ? h('div', { class: 'message', text: p.message }) : null,
    h('label', { class: 'consent', for: 'consent' }, consent, h('span', {},
      'I agree to use electronic records and signatures for this document, as permitted by the U.S. ESIGN Act and UETA (and similar laws), ' +
      `and that my electronic signature is as valid as my handwritten one. I can ask ${sender} for a paper copy, and I can withdraw this consent by declining before I finish.`)),
    cont,
    p.accessCodeHash ? null : h('div', { class: 'row', style: { 'justify-content': 'center', 'margin-top': '10px' } },
      h('button', { class: 'btn ghost danger small', onclick: () => declineModal() }, 'Decline to ' + verb()))
  )), footer())
}

function codeScreen() {
  const input = h('input', { class: 'input', id: 'code', autocomplete: 'one-time-code', 'aria-describedby': 'code-err' })
  const err = h('div', { class: 'err', id: 'code-err', 'aria-live': 'polite' })
  let tries = 0
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault()
    if (!input.value.trim()) return
    if (await accessCodeMatches(S.payload.accessCodeHash, input.value)) { S.codeOk = true; identityScreen() }
    else { tries++; err.textContent = tries > 4 ? 'That code is still not correct. Ask the sender to confirm it.' : 'That access code is not correct.'; input.select() }
  } },
  h('label', { class: 'lbl', for: 'code' }, 'Access code', input), err,
  h('button', { class: 'btn primary lg block', type: 'submit' }, 'Continue'))
  mount(h('div', { class: 'narrow' }, h('div', { class: 'card' },
    h('div', { class: 'icon-badge', 'aria-hidden': 'true' }, '🔑'),
    h('h1', { text: 'Enter access code' }),
    h('p', { class: 'muted', text: `${S.payload.senderName || 'The sender'} protected this document with a code. They should have shared it with you separately (not in the email).` }),
    form)), footer())
  input.focus()
}

function identityScreen() {
  const me = S.me
  const box = h('input', { type: 'checkbox', id: 'declare' })
  const btn = h('button', { class: 'btn primary lg block', type: 'submit', disabled: true }, 'Continue')
  box.addEventListener('change', () => { btn.disabled = !box.checked })
  mount(h('div', { class: 'narrow' }, h('div', { class: 'card' },
    h('div', { class: 'icon-badge', 'aria-hidden': 'true' }, '👤'),
    h('h1', { text: 'Confirm your identity' }),
    h('p', { class: 'muted' }, 'This document is addressed to ', h('b', { text: me.name }), me.email ? ` (${me.email})` : '', '. Your declaration is recorded in the audit trail.'),
    h('form', { class: 'stack', style: { 'margin-top': '14px' }, onsubmit: (e) => { e.preventDefault(); if (box.checked) { S.typedName = me.name; signView() } } },
      h('label', { class: 'consent', for: 'declare' }, box,
        h('span', {}, 'I declare that I am ', h('b', { text: me.name }), ', the person this document is addressed to, and that I am signing it myself.')),
      btn)
  )), footer())
  box.focus()
}

// ---------- signing view ----------
const myFields = () => S.env.fields.filter((f) => f.recipientId === S.me.id).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
const eff = () => effectiveValues(S.env.fields, S.values)

let pdfjsLib = null
async function loadPdfJs() {
  if (pdfjsLib) return pdfjsLib
  pdfjsLib = await import(PDFJS)
  // cross-origin module worker via a same-origin blob wrapper
  const wrapper = URL.createObjectURL(new Blob([`import ${JSON.stringify(PDFJS_WORKER)};`], { type: 'text/javascript' }))
  pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(wrapper, { type: 'module' })
  return pdfjsLib
}

async function signView() {
  const me = S.me
  const fields = myFields()
  const progTxt = h('span', { class: 'progress-txt', 'aria-live': 'polite' })
  const progBar = h('div')
  const nextBtn = h('button', { class: 'btn', onclick: nextField }, 'Start')
  const finishLabel = me.role === 'approver' ? 'Approve' : me.role === 'viewer' ? 'I have reviewed it' : 'Finish'
  const finishBtn = h('button', { class: 'btn primary', onclick: finish }, finishLabel)
  const declineBtn = h('button', { class: 'btn ghost danger', onclick: () => declineModal(), 'aria-label': 'Decline' }, 'Decline')
  S.ui = { progTxt, progBar, nextBtn, finishBtn }
  const pages = h('div', { class: 'pages', id: 'pages' })
  mount(
    h('div', { class: 'sign-head' }, h('h1', { text: S.env.title }), h('p', { class: 'muted small', text: `From ${S.payload.senderName || S.env.senderName}${S.payload.senderEmail ? ' · ' + S.payload.senderEmail : ''} · Signing as ${me.name}` })),
    h('div', { class: 'bar' }, h('div', { class: 'bar-inner' },
      h('div', { class: 'progress-wrap row', style: { flex: '1', 'flex-wrap': 'nowrap' } },
        h('span', { class: 'swatch', style: { width: '10px', height: '10px', 'border-radius': '50%', background: me.color || '#4F46E5', flex: 'none' }, 'aria-hidden': 'true' }),
        progTxt, h('div', { class: 'progress', 'aria-hidden': 'true' }, progBar)),
      declineBtn,
      fields.some((f) => f.type !== 'formula') ? nextBtn : null,
      finishBtn)),
    pages, footer()
  )
  refresh()
  try {
    const lib = await loadPdfJs()
    S.pdfDoc = await lib.getDocument({ data: S.pdfBytes.slice(), isEvalSupported: false, useSystemFonts: true }).promise
    await renderPages(pages)
    let w = window.innerWidth
    window.addEventListener('resize', debounce(() => { if (Math.abs(window.innerWidth - w) > 40) { w = window.innerWidth; renderPages(pages) } }, 250))
  } catch (e) {
    console.error(e)
    pages.replaceChildren(h('div', { class: 'card' }, h('h2', { text: 'Could not display the document' }), h('p', { class: 'muted', text: 'Your browser could not load the PDF viewer. Check your connection and reload the page.' }),
      h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Reload')))
  }
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms) } }

async function renderPages(container) {
  const doc = S.pdfDoc
  const width = Math.min(container.clientWidth - (window.innerWidth < 640 ? 16 : 32), 920)
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
  container.replaceChildren()
  S.fieldEls.clear()
  const els = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const base = page.getViewport({ scale: 1 })
    const scale = width / base.width
    const vp = page.getViewport({ scale })
    const box = h('div', { class: 'page', 'data-page': String(i - 1), style: { width: `${vp.width}px`, height: `${vp.height}px` }, role: 'region', 'aria-label': `Page ${i} of ${doc.numPages}` },
      h('div', { class: 'page-loading', text: `Loading page ${i}…` }))
    container.append(box)
    els.push({ page, vp, box, i })
    placeFields(box, vp, i - 1, scale)
  }
  refresh()
  // render canvases lazily
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue
      io.unobserve(en.target)
      const it = els.find((x) => x.box === en.target)
      if (it) drawPage(it, dpr)
    }
  }, { rootMargin: '600px 0px' })
  els.forEach((e) => io.observe(e.box))
}

async function drawPage({ page, vp, box, i }, dpr) {
  const canvas = h('canvas', { class: 'pdf', 'aria-hidden': 'true' })
  canvas.width = Math.floor(vp.width * dpr)
  canvas.height = Math.floor(vp.height * dpr)
  const ctx = canvas.getContext('2d')
  try {
    await page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise
    box.querySelector('.page-loading')?.remove()
    box.prepend(canvas)
    if (!box.querySelector('.page-num')) box.append(h('span', { class: 'page-num', 'aria-hidden': 'true', text: `${i}` }))
  } catch (e) { console.error(e) }
}

/** PDF user space (origin bottom-left) → viewport CSS rect; convertToViewportRectangle handles /Rotate and the crop box offset. */
function rectOf(vp, f) {
  const [x1, y1, x2, y2] = vp.convertToViewportRectangle([f.x, f.y, f.x + f.width, f.y + f.height])
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
}

function placeFields(box, vp, pageIdx, scale) {
  const all = S.env.fields
  const e = eff()
  // others' completed values (read-only)
  for (const f of all.filter((x) => x.page === pageIdx && x.recipientId !== S.me.id)) {
    const v = e[f.id]
    if (!v || !isVisible(f, all, e)) continue
    const r = rectOf(vp, f)
    const el = h('div', { class: 'f ro', style: px(r), 'aria-hidden': 'true' })
    const fs = Math.min(12, f.height * 0.7) * scale
    if (f.type === 'signature' || f.type === 'initials') el.append(h('img', { src: v, alt: '' }))
    else if (f.type === 'checkbox') { if (v !== 'true') continue; el.append(h('span', { style: { margin: 'auto', 'font-size': `${Math.min(r.width, r.height) * 0.9}px`, 'font-weight': '700' } }, '✓')) }
    else if (f.type === 'attachment') el.append(h('span', { style: { 'font-size': `${fs}px` }, text: '📎 ' + attachmentName(v) }))
    else el.append(h('span', { style: { 'font-size': `${fs}px`, 'white-space': 'nowrap' }, text: v }))
    box.append(el)
  }
  for (const f of myFields().filter((x) => x.page === pageIdx)) {
    const el = fieldWidget(f, rectOf(vp, f), scale)
    S.fieldEls.set(f.id, el)
    box.append(el)
  }
}
const px = (r) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })

const LABEL = { signature: 'Sign', initials: 'Initial', name: 'Name', email: 'Email', date: 'Date', text: 'Text', checkbox: 'Checkbox', dropdown: 'Choose', radio: 'Choose one', number: 'Number', formula: 'Calculated', attachment: 'Attach file' }

function fieldWidget(f, r, scale) {
  const color = S.me.color || '#4F46E5'
  const fs = Math.max(9, Math.min(12, f.height * 0.7) * scale)
  const name = f.label || LABEL[f.type]
  const el = h('div', { class: 'f', 'data-field-id': f.id, style: { ...px(r), '--fc': color, 'font-size': `${fs}px` } })
  const setVal = (v) => { S.values[f.id] = v; S.activeId = f.id; refresh() }
  const focus = () => { S.activeId = f.id; markActive() }
  if (f.required && f.type !== 'formula') el.append(h('span', { class: 'req', 'aria-hidden': 'true' }, '*'))

  if (f.type === 'signature' || f.type === 'initials') {
    const btn = h('button', { class: 'fill', type: 'button', 'aria-label': `${name}${f.required ? ' (required)' : ''}`, onfocus: focus, onclick: () => { S.activeId = f.id; S.values[f.id] ? sigModal(f) : applySig(f) } })
    el.append(btn)
    el._render = (v) => { btn.replaceChildren(v ? h('img', { src: v, alt: `Your ${f.type}` }) : h('span', { class: 'ph', style: { 'font-size': `${Math.max(11, Math.min(14, r.height * 0.4))}px` } }, (f.type === 'signature' ? '✍ ' : '') + LABEL[f.type])) }
  } else if (f.type === 'checkbox') {
    el.classList.add('check')
    const btn = h('button', { class: 'fill', type: 'button', role: 'checkbox', 'aria-label': name, onfocus: focus, onclick: () => setVal(S.values[f.id] === 'true' ? 'false' : 'true') })
    el.append(btn)
    el._render = (v) => { btn.setAttribute('aria-checked', String(v === 'true')); btn.textContent = v === 'true' ? '✓' : ''; btn.style.setProperty('font-size', `${Math.min(r.width, r.height) * 0.85}px`); btn.style.setProperty('font-weight', '700') }
  } else if (f.type === 'radio') {
    el.classList.add('radio')
    const opts = f.options ?? []
    const group = h('div', { role: 'radiogroup', 'aria-label': name, style: { display: 'flex', 'flex-direction': 'column', height: '100%', width: '100%' } })
    const rowH = r.height / Math.max(1, opts.length)
    const btns = opts.map((o) => h('button', { type: 'button', role: 'radio', onfocus: focus, onclick: () => setVal(o), style: { 'font-size': `${Math.min(10 * scale, rowH * 0.7)}px` } },
      h('span', { class: 'dot', style: { width: `${Math.min(10 * scale, rowH * 0.7)}px`, height: `${Math.min(10 * scale, rowH * 0.7)}px` } }), o))
    group.append(...btns)
    el.append(group)
    el._render = (v) => btns.forEach((b, i) => { b.setAttribute('aria-checked', String(opts[i] === v)); b.tabIndex = opts[i] === v || (!v && i === 0) ? 0 : -1 })
  } else if (f.type === 'dropdown') {
    const sel = h('select', { 'aria-label': name, onfocus: focus, onchange: (e) => setVal(e.target.value) },
      h('option', { value: '' }, f.label ? `${f.label}…` : 'Choose…'), ...(f.options ?? []).map((o) => h('option', { value: o }, o)))
    el.append(sel)
    el._render = (v) => { if (sel.value !== (v ?? '')) sel.value = v ?? '' }
  } else if (f.type === 'formula') {
    el.classList.add('formula')
    const span = h('span', { 'aria-live': 'polite' })
    el.append(span)
    el.title = `= ${f.formula ?? ''}`
    el._render = (v) => { span.textContent = v ?? ''; el.setAttribute('aria-label', `${f.label || 'Calculated'}: ${v ?? ''}`) }
  } else if (f.type === 'attachment') {
    const file = h('input', { type: 'file', hidden: true, onchange: async (e) => {
      const fl = e.target.files?.[0]
      e.target.value = ''
      if (!fl) return
      if (fl.size > MAX_ATTACH) return toast('That file is larger than 10 MB.', true)
      const url = await readDataUrl(fl)
      // desktop format: data:<mime>;name=<uri-encoded>;base64,....
      setVal(url.replace(/^data:([^;,]*)(;base64)?,/, (_m, mime) => `data:${mime || 'application/octet-stream'};name=${encodeURIComponent(fl.name)};base64,`))
    } })
    const btn = h('button', { class: 'fill', type: 'button', 'aria-label': `${name}${f.required ? ' (required)' : ''}`, onfocus: focus, onclick: () => file.click() })
    el.append(btn, file)
    el._render = (v) => { btn.textContent = v ? '📎 ' + attachmentName(v) : '📎 ' + (f.label || 'Attach file') }
  } else {
    const isNum = f.type === 'number'
    const inp = h('input', {
      type: f.type === 'email' ? 'email' : 'text', inputmode: isNum ? 'decimal' : undefined, 'aria-label': `${name}${f.required ? ' (required)' : ''}`,
      placeholder: f.label || LABEL[f.type], value: S.values[f.id] ?? '', autocomplete: f.type === 'name' ? 'name' : f.type === 'email' ? 'email' : 'off',
      maxlength: f.validation?.maxLength ? String(f.validation.maxLength) : undefined,
      onfocus: focus, oninput: (e) => { S.values[f.id] = e.target.value; refresh(true) }
    })
    el.append(inp)
    el._render = (v) => { if (document.activeElement !== inp && inp.value !== (v ?? '')) inp.value = v ?? '' }
  }
  return el
}

const readDataUrl = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(file) })

function markActive() {
  for (const [id, el] of S.fieldEls) el.classList.toggle('active', id === S.activeId)
  if (S.ui) S.ui.nextBtn.textContent = S.activeId ? 'Next field' : 'Start'
}

/** Update visibility, formulas, filled state and progress in place (keeps focus in inputs). */
function refresh() {
  const all = S.env.fields
  const e = eff()
  const mine = myFields()
  for (const f of mine) {
    const el = S.fieldEls.get(f.id)
    if (!el) continue
    const vis = isVisible(f, all, e)
    el.hidden = !vis
    el.classList.toggle('filled', f.type === 'formula' ? !!e[f.id] : isFilled(f, e[f.id]))
    el._render?.(e[f.id])
  }
  const shown = mine.filter((f) => isVisible(f, all, e))
  const req = shown.filter((f) => f.required && f.type !== 'formula')
  const done = req.filter((f) => isFilled(f, e[f.id])).length
  if (S.ui) {
    const role = S.me.role
    S.ui.progTxt.textContent = req.length ? `${done} of ${req.length} required` : role === 'viewer' ? 'Review the document, then confirm' : role === 'approver' ? 'Review, then approve or decline' : 'No required fields'
    S.ui.progBar.style.setProperty('width', `${req.length ? (done / req.length) * 100 : 100}%`)
  }
  markActive()
}

function focusField(f) {
  S.activeId = f.id
  markActive()
  const el = S.fieldEls.get(f.id)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => el.querySelector('input,select,button')?.focus({ preventScroll: true }), 300)
  } else document.querySelector(`[data-page="${f.page}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

function nextField() {
  const all = S.env.fields
  const e = eff()
  const mine = myFields()
  const idx = mine.findIndex((f) => f.id === S.activeId)
  const ordered = [...mine.slice(idx + 1), ...mine.slice(0, idx + 1)]
  const pending = ordered.filter((f) => f.type !== 'formula' && isVisible(f, all, e))
  const target = pending.find((f) => f.required && !isFilled(f, e[f.id])) ?? pending.find((f) => !isFilled(f, e[f.id]))
  if (target) {
    focusField(target)
    if (target.type === 'signature' || target.type === 'initials') applySig(target)
  } else finish()
}

function applySig(f) {
  const k = f.type
  if (S.adopted[k] && !S.values[f.id]) { S.values[f.id] = S.adopted[k]; refresh() }
  else sigModal(f)
}

function cleanValues() {
  const all = S.env.fields
  const e = eff()
  const out = {}
  for (const f of myFields()) {
    if (f.type === 'formula' || !isVisible(f, all, e)) continue
    const v = S.values[f.id]
    if (v != null && v !== '') out[f.id] = v
  }
  return out
}

function finish() {
  const me = S.me
  const errs = validateRecipient(S.env.fields, me.id, S.values)
  for (const el of S.fieldEls.values()) el.classList.remove('invalid')
  const first = myFields().find((f) => errs[f.id])
  if (first) {
    S.fieldEls.get(first.id)?.classList.add('invalid')
    toast(errs[first.id], true)
    focusField(first)
    return
  }
  const action = me.role === 'approver' ? 'approved' : me.role === 'viewer' ? 'viewed' : 'signed'
  const title = action === 'approved' ? 'Approve this document?' : action === 'viewed' ? 'Confirm you reviewed it?' : 'Ready to sign?'
  const cta = action === 'approved' ? 'Approve' : action === 'viewed' ? 'Confirm' : 'Sign and submit'
  modal(title, (close) => {
    const btn = h('button', { class: 'btn primary', onclick: async () => { btn.disabled = true; btn.textContent = 'Submitting…'; const ok = await submit(action); if (!ok) { btn.disabled = false; btn.textContent = cta } else close() } }, cta)
    return {
      body: [h('p', { class: 'muted', style: { margin: 0 } },
        action === 'signed'
          ? `By selecting “${cta}”, I, ${me.name}, agree that the signatures and initials I placed are my electronic signature, with the same legal effect as my handwritten signature.`
          : action === 'approved'
            ? `By selecting “Approve”, I, ${me.name}, approve this document electronically.`
            : `By selecting “Confirm”, I, ${me.name}, confirm I have reviewed this document.`)],
      footer: [h('button', { class: 'btn ghost', onclick: close }, 'Cancel'), btn]
    }
  })
}

function declineModal() {
  modal(`Decline to ${verb()}`, (close) => {
    const ta = h('textarea', { class: 'input', id: 'reason', rows: 3, placeholder: 'Let the sender know why (optional)' })
    const btn = h('button', { class: 'btn danger-solid', onclick: async () => {
      btn.disabled = true; btn.textContent = 'Submitting…'
      const ok = await submit('declined', ta.value.trim())
      if (!ok) { btn.disabled = false; btn.textContent = 'Decline' } else close()
    } }, 'Decline')
    return {
      body: [h('p', { class: 'muted', style: { 'margin-top': 0 }, text: `${S.payload.senderName || 'The sender'} will be told you declined. The document will stop for everyone.` }),
        h('label', { class: 'lbl', for: 'reason' }, 'Reason', ta)],
      footer: [h('button', { class: 'btn ghost', onclick: close }, 'Cancel'), btn],
      focus: ta
    }
  })
}

async function submit(action, reason) {
  if (S.busy) return false
  S.busy = true
  let progress = null
  try {
    const methods = ['email-link']
    if (S.payload.accessCodeHash) methods.push('access-code')
    if (action !== 'declined') methods.push('declaration')
    const reply = {
      v: 1, envelopeId: S.env.id, recipientId: S.me.id, action,
      values: action === 'declined' ? {} : cleanValues(),
      declineReason: action === 'declined' ? (reason || 'No reason given') : undefined,
      verification: { methods, typedName: S.typedName || undefined },
      signedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      pdfSha256: S.pdfHash
    }
    progress = submittingOverlay(action)
    progress.set(15, 'Encrypting your response…')
    const blob = await encrypt(new TextEncoder().encode(JSON.stringify(reply)))
    progress.set(40, 'Sending securely…')
    await relay('PUT', `/s/${S.id}/reply`, blob)
    progress.set(100, 'Submitted')
    await new Promise((r) => setTimeout(r, 350))
    progress.close()
    doneScreen(action)
    return true
  } catch (e) {
    if (e?.kind === 'submitted' || e?.kind === 'expired') { showError(e); return true }
    toast(e?.message || 'Could not submit. Please try again.', true)
    return false
  } finally {
    progress?.close()
    S.busy = false
  }
}

/** Full-screen "Submitting…" overlay with a progress bar that keeps creeping while the upload runs. */
function submittingOverlay(action) {
  document.querySelectorAll('.backdrop').forEach((b) => b.remove())
  const label = action === 'declined' ? 'Submitting your decline' : action === 'approved' ? 'Submitting your approval' : action === 'viewed' ? 'Submitting' : 'Submitting your signature'
  const fill = h('div', { class: 'pbar-fill' })
  const status = h('p', { class: 'muted', 'aria-live': 'polite', text: 'Preparing…' })
  const pct = h('div', { class: 'pbar-pct', text: '0%' })
  const el = h('div', { class: 'backdrop submit-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
    h('div', { class: 'card submit-card' },
      h('div', { class: 'spinner', 'aria-hidden': 'true' }),
      h('h2', { text: label }),
      status,
      h('div', { class: 'pbar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill),
      pct,
      h('p', { class: 'faint small', text: 'This usually takes a few seconds. Please keep this page open.' })))
  document.body.appendChild(el)
  let cur = 0, target = 5
  const paint = () => { fill.style.width = cur + '%'; pct.textContent = Math.round(cur) + '%'; el.querySelector('.pbar').setAttribute('aria-valuenow', String(Math.round(cur))) }
  const timer = setInterval(() => {
    // ease toward the target; while waiting on the network, creep slowly up to 92%
    if (cur < target) cur = Math.min(target, cur + Math.max(0.6, (target - cur) * 0.18))
    else if (target < 100 && cur < 92) cur += 0.35
    paint()
  }, 60)
  return {
    set(p, msg) { target = Math.max(target, p); if (msg) status.textContent = msg; if (p >= 100) { cur = 100; paint() } },
    close() { clearInterval(timer); el.remove() }
  }
}

function doneScreen(action) {
  const sender = S.payload.senderName || 'the sender'
  if (action === 'declined') return messageScreen('bad', 'You declined', `We let ${sender} know. You can close this page.`)
  const t = action === 'approved' ? 'Approved — thank you' : action === 'viewed' ? 'Thanks for reviewing' : 'Done — thank you for signing'
  messageScreen('ok', t, `Your response was encrypted and sent to ${sender}. You’ll receive the completed copy by email once everyone has finished. You can close this page.`)
}

// ---------- modal ----------
function modal(title, build) {
  const prev = document.activeElement
  const back = h('div', { class: 'backdrop' })
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); prev?.focus?.() }
  const onKey = (e) => {
    if (e.key === 'Escape') close()
    if (e.key === 'Tab') {
      const items = [...back.querySelectorAll('button,input,select,textarea,[tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent)
      if (!items.length) return
      const first = items[0]; const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
  }
  const { body, footer: foot, focus } = build(close)
  const titleId = 'm' + Math.random().toString(36).slice(2)
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('header', {}, h('h2', { id: titleId, text: title }), h('button', { class: 'btn ghost', 'aria-label': 'Close', onclick: close }, '✕')),
    h('div', { class: 'body' }, body), h('footer', {}, foot))
  back.append(m)
  back.addEventListener('mousedown', (e) => { if (e.target === back) close() })
  document.body.append(back)
  document.addEventListener('keydown', onKey)
  setTimeout(() => (focus ?? m.querySelector('footer .btn.primary, footer .btn:last-child'))?.focus(), 30)
  return close
}

// ---------- signature capture ----------
function sigModal(f) {
  const kind = f.type
  const defaultText = kind === 'signature' ? S.me.name : initialsOf(S.me.name)
  modal(kind === 'signature' ? 'Adopt your signature' : 'Adopt your initials', (close) => {
    let tab = 'draw'
    let fontKey = SIG_FONTS[0].key
    let uploaded = null
    const ink = '#1b2a6b'
    // draw
    const canvas = h('canvas', { 'aria-label': 'Signature drawing area. Draw with your mouse, finger or stylus.', role: 'img' })
    const pad = h('div', { class: 'pad' }, canvas, h('div', { class: 'line' }), h('div', { class: 'hint', text: 'Draw here' }))
    let drawn = false
    const ctx = canvas.getContext('2d')
    const sizeCanvas = () => {
      const r = pad.getBoundingClientRect(); const d = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(r.width * d)); canvas.height = Math.max(1, Math.round(r.height * d))
      ctx.setTransform(d, 0, 0, d, 0, 0); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = ink
      drawn = false
    }
    let last = null
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure || 0.5 } }
    canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); canvas.setPointerCapture(e.pointerId); last = pt(e) })
    canvas.addEventListener('pointermove', (e) => {
      if (!last) return
      e.preventDefault()
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]
      for (const ev of events) {
        const p = pt(ev)
        ctx.lineWidth = e.pointerType === 'pen' ? 1.2 + p.p * 2.6 : 2.4
        ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke()
        last = p
      }
      drawn = true; pad.querySelector('.hint').hidden = true; update()
    })
    const end = () => { last = null }
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end)
    const clear = h('button', { class: 'btn ghost small', type: 'button', onclick: () => { sizeCanvas(); pad.querySelector('.hint').hidden = false; update() } }, 'Clear')
    const drawPane = h('div', {}, pad, h('div', { class: 'row end' }, clear))
    // type
    const txt = h('input', { class: 'input', value: defaultText, 'aria-label': kind === 'signature' ? 'Type your name' : 'Type your initials', oninput: () => { renderFonts(); update() } })
    const fontsBox = h('div', { class: 'fonts', role: 'radiogroup', 'aria-label': 'Signature style' })
    const renderFonts = () => fontsBox.replaceChildren(...SIG_FONTS.map((fo) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(fo.key === fontKey), 'aria-label': fo.label, style: { 'font-family': fo.css }, onclick: () => { fontKey = fo.key; renderFonts(); update() } }, txt.value || defaultText)))
    renderFonts()
    const typePane = h('div', { hidden: true }, txt, fontsBox)
    // upload
    const prev = h('div', { class: 'upload-prev' }, h('span', { class: 'muted small', text: 'PNG or JPG, ideally on a white background' }))
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'input', 'aria-label': 'Upload an image of your signature', onchange: async (e) => {
      const fl = e.target.files?.[0]
      if (!fl) return
      if (fl.size > 5 * 1024 * 1024) return toast('Please choose an image under 5 MB.', true)
      try { uploaded = await imageToPng(await readDataUrl(fl)); prev.replaceChildren(h('img', { src: uploaded, alt: 'Uploaded signature preview' })) } catch { toast('That image could not be read.', true) }
      update()
    } })
    const uploadPane = h('div', { hidden: true }, file, prev)
    const panes = { draw: drawPane, type: typePane, upload: uploadPane }
    const tabBtns = ['draw', 'type', 'upload'].map((t) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(t === tab), onclick: () => setTab(t) }, { draw: 'Draw', type: 'Type', upload: 'Upload' }[t]))
    const setTab = (t) => {
      tab = t
      tabBtns.forEach((b, i) => b.setAttribute('aria-selected', String(['draw', 'type', 'upload'][i] === t)))
      for (const [k, p] of Object.entries(panes)) p.hidden = k !== t
      if (t === 'draw') requestAnimationFrame(sizeCanvas)
      update()
    }
    const adopt = h('button', { class: 'btn primary', disabled: true, onclick: async () => {
      let url = null
      if (tab === 'draw' && drawn) url = trimCanvas(canvas)
      else if (tab === 'type' && txt.value.trim()) url = await typedToPng(txt.value.trim(), SIG_FONTS.find((x) => x.key === fontKey).css, ink)
      else if (tab === 'upload') url = uploaded
      if (!url) return
      S.adopted[kind] = url
      S.values[f.id] = url
      close()
      refresh()
    } }, 'Adopt and sign')
    const update = () => { adopt.disabled = !((tab === 'draw' && drawn) || (tab === 'type' && txt.value.trim()) || (tab === 'upload' && uploaded)) }
    requestAnimationFrame(sizeCanvas)
    const body = [
      h('div', { class: 'tabs', role: 'tablist' }, tabBtns), drawPane, typePane, uploadPane,
      h('p', { class: 'muted small', style: { 'margin-bottom': 0 }, text: 'By adopting, you agree this is your electronic signature and that it will be used wherever you sign this document.' })
    ]
    return { body, footer: [h('button', { class: 'btn ghost', onclick: close }, 'Cancel'), adopt], focus: tabBtns[0] }
  })
}

function trimCanvas(c) {
  const ctx = c.getContext('2d')
  const { width, height } = c
  const data = ctx.getImageData(0, 0, width, height).data
  let x0 = width, y0 = height, x1 = 0, y1 = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y }
  if (x1 <= x0 || y1 <= y0) return c.toDataURL('image/png')
  const pad = 8
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width, x1 + pad); y1 = Math.min(height, y1 + pad)
  const out = document.createElement('canvas')
  out.width = x1 - x0; out.height = y1 - y0
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

async function typedToPng(text, fontCss, ink) {
  const size = 96
  try { await document.fonts.load(`${size}px ${fontCss}`, text) } catch { /* fallback font */ }
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')
  ctx.font = `${size}px ${fontCss}`
  const w = Math.ceil(ctx.measureText(text).width) + 40
  c.width = w; c.height = Math.round(size * 1.6)
  ctx.font = `${size}px ${fontCss}`
  ctx.fillStyle = ink
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 20, c.height / 2)
  return trimCanvas(c)
}

function imageToPng(dataUrl) {
  return new Promise((res, rej) => {
    const img = new Image()
    img.onload = () => {
      const s = Math.min(1, 900 / img.width, 400 / img.height)
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s))
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0, c.width, c.height)
      // make near-white pixels transparent so the signature sits cleanly on the page
      const d = ctx.getImageData(0, 0, c.width, c.height)
      for (let i = 0; i < d.data.length; i += 4) if (d.data[i] > 235 && d.data[i + 1] > 235 && d.data[i + 2] > 235) d.data[i + 3] = 0
      ctx.putImageData(d, 0, 0)
      res(c.toDataURL('image/png'))
    }
    img.onerror = rej
    img.src = dataUrl
  })
}

window.addEventListener('hashchange', () => start())
start()
