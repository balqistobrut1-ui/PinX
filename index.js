const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  downloadContentFromMessage,
  fetchLatestBaileysVersion,
  prepareWAMessageMedia,
  generateMessageIDV2,
  generateMessageID,
  proto,
} = require('@whiskeysockets/baileys')
const pino = require('pino')
const { spawn, execFile } = require('child_process')
const { promisify } = require('util')
const webpmux = require('node-webpmux')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const execFileP = promisify(execFile)

const PHONE = '62' // ganti dengan nomor WhatsApp format 62xxx tanpa +
const PREFIXES = ['.', '!']
// Durasi media tidak dipotong oleh bot; batas akhir mengikuti WhatsApp.
const MAX_STICKER_BYTES = 1_000_000
// true = bot membalas info diagnosa tiap ada stiker masuk di chat pribadi (matikan kalau sudah tidak perlu)
const DEBUG_STIKER = true

const TMP = path.join(__dirname, 'tmp')
fs.mkdirSync(TMP, { recursive: true })

const TT_REGEX = /https?:\/\/(?:[\w-]+\.)?tiktok\.com\/\S+/i
const X_REGEX = /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\/\s]+\/status\/(\d+)/i
const PIN_REGEX = /https?:\/\/(?:[\w-]+\.)?(?:pinterest\.[\w.]+|pin\.it)\/\S+/i

const MENU_TEXT = `╔══════════════════════╗
     🤖  *ZENO BOT*  🤖
╚══════════════════════╝

┌─〔 🎨 *STIKER* 〕
│ .s            ›  gambar / video → stiker
│ .s (reply)    ›  reply media lalu ketik .s
│ .sa           ›  simpan audio / tampilkan pilihan audio
│ .sa 2         ›  buat stiker bersuara pakai audio nomor 2
│ .la           ›  daftar audio tersimpan milik sendiri
│ .la 1         ›  kirim audio nomor 1 (MP3 biasa)
│ .lah 1        ›  hapus audio nomor 1
│ .rn 1 Nama    ›  ganti nama audio nomor 1
│ .a (reply)    ›  reply stiker bersuara → ambil audionya (MP3)
│ .sj (reply)   ›  stiker bersuara → stiker biasa
│
├─〔 📥 *DOWNLOADER* 〕
│ .tt <link>      ›  TikTok video / slide foto
│ .ttaudio <link> ›  TikTok audio (MP3)
│ .x <link>       ›  X/Twitter video, GIF, foto
│ .pin <link>     ›  Pinterest foto / video / GIF
│
├─〔 ℹ️ *LAINNYA* 〕
│ .toaudio        ›  video apa pun → audio MP3
│ .menu           ›  tampilkan menu ini
└──────────────────────

✨ _Kirim media dengan caption .s atau reply media lalu ketik .s_
`

// ---------- helper umum ----------
function ytdlp(args) {
  return execFileP('yt-dlp', [
    '--no-warnings', '--retries', '3', '--fragment-retries', '3',
    '--extractor-retries', '3', '--socket-timeout', '30',
    '--concurrent-fragments', '4', ...args,
  ], { maxBuffer: 50 * 1024 * 1024 }).then((r) => r.stdout)
}

async function fetchBuffer(url, headers = {}) {
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return Buffer.from(await res.arrayBuffer())
}

function getMeta(html, prop) {
  const tag = html.match(new RegExp(`<meta[^>]+property=["']${prop}["'][^>]*>`, 'i'))
  if (!tag) return null
  const content = tag[0].match(/content=["']([^"']+)["']/i)
  return content ? content[1].replace(/&amp;/g, '&') : null
}

function cleanup(files) {
  for (const f of files) if (f && fs.existsSync(f)) fs.unlinkSync(f)
}

// deteksi jenis file dari isi, bukan dari URL
function detectKind(buf) {
  if (!buf || buf.length < 12) return null
  if (buf.slice(0, 3).toString() === 'GIF') return 'gif'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg'
  if (buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') return 'png'
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp'
  if (buf.slice(4, 8).toString() === 'ftyp') return 'mp4'
  return null
}

// kirim media sesuai jenis aslinya (gambar / video / GIF)
async function sendMedia(sock, from, m, buf, caption = '', forceGif = false) {
  let kind = detectKind(buf)
  if (!kind) throw new Error('format tidak dikenali')

  if (kind === 'gif') {
    buf = await gifToMp4(buf)
    kind = 'mp4'
    forceGif = true
  }

  if (kind === 'mp4') {
    return sock.sendMessage(from, { video: buf, caption, gifPlayback: forceGif }, { quoted: m })
  }
  return sock.sendMessage(from, { image: buf, caption }, { quoted: m })
}

// ---------- konversi ----------
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    p.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-6000)
    })
    p.on('error', reject)
    p.on('close', (code) => (
      code === 0
        ? resolve()
        : reject(new Error('ffmpeg exit ' + code + (stderr.trim() ? ': ' + stderr.trim().slice(-1800) : '')))
    ))
  })
}

async function gifToMp4(buf) {
  const inp = path.join(TMP, crypto.randomUUID() + '.gif')
  const out = path.join(TMP, crypto.randomUUID() + '.mp4')
  fs.writeFileSync(inp, buf)
  try {
    await runFfmpeg([
      '-i', inp, '-movflags', 'faststart', '-pix_fmt', 'yuv420p',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-an', out,
    ])
    return fs.readFileSync(out)
  } finally {
    cleanup([inp, out])
  }
}

async function toWebp(inputPath, isVideo, quality = 70, fps = 15, sec = 0, size = 512, level = 4, start = 0) {
  const output = path.join(TMP, crypto.randomUUID() + '.webp')
  // isi gambar boleh lebih kecil dari 512 (sisanya transparan), kanvas tetap 512x512
  const vf =
    `scale=${size}:${size}:force_original_aspect_ratio=decrease,` +
    `format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=${fps}`
  // Video wajib memakai encoder animasi; libwebp biasa hanya menghasilkan satu frame.
  const encoder = isVideo ? 'libwebp_anim' : 'libwebp'
  const args = [...(start > 0 ? ['-ss', String(start)] : []), '-i', inputPath, '-vf', vf, '-c:v', encoder, '-lossless', '0',
    '-q:v', String(quality), '-compression_level', String(level), '-loop', '0', '-an']
  if (isVideo) {
    if (sec > 0) args.push('-t', String(sec))
  } else {
    args.push('-frames:v', '1')
  }
  args.push(output)
  await runFfmpeg(args)
  return output
}

async function addExif(webpPath) {
  const img = new webpmux.Image()
  await img.load(webpPath)
  const json = {
    'sticker-pack-id': crypto.randomUUID(),
    emojis: ['🤖'],
  }
  const header = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00,
    0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ])
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8')
  const exif = Buffer.concat([header, jsonBuf])
  exif.writeUIntLE(jsonBuf.length, 14, 4)
  img.exif = exif
  return await img.save(null)
}

// ---------- stiker bersuara ----------
// Struktur pesan (dari library lain yang sudah berhasil kirim):
// Message.audioStickerMessage (field 134) = FutureProofMessage { message = Message {
//   stickerMessage (field 26) = StickerMessage { ...stiker biasa..., audioMessage (field 26) } } }
// Proto Baileys belum punya field ini, jadi di-encode manual dan ditempel lewat patch encode.
const AUDIO_STICKER_FIELD = 134
const STICKER_AUDIO_FIELD = 26

function varint(n) {
  const out = []
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80)
    n = Math.floor(n / 128)
  }
  out.push(n)
  return Buffer.from(out)
}

function lenField(fieldNo, buf) {
  return Buffer.concat([varint((fieldNo << 3) | 2), varint(buf.length), buf])
}

let encodePatched = false
function patchEncodeForAudioSticker() {
  if (encodePatched) return
  const orig = proto.Message.encode
  proto.Message.encode = function (msg, writer) {
    const w = orig.call(this, msg, writer)
    if (msg && msg.rawAudioSticker) {
      w.uint32((AUDIO_STICKER_FIELD << 3) | 2).bytes(msg.rawAudioSticker)
    }
    return w
  }
  encodePatched = true
}

// ---- baca audio dari stiker bersuara yang MASUK ----
// Proto Baileys tidak kenal field audio stiker, jadi saat decode field itu dibuang. Solusinya: bungkus
// proto.Message.decode, pindai byte mentahnya, lalu simpan bytes AudioMessage di msg.stickerAudioRaw.
// Dua jalur dicoba: (A) 134 -> 1 -> 26 -> 26, (B) stickerMessage(26) -> audioMessage(26).
function readVarint(buf, pos, end) {
  let val = 0
  let mul = 1
  while (pos < end) {
    const b = buf[pos++]
    val += (b & 0x7f) * mul
    if (!(b & 0x80)) return [val, pos]
    mul *= 128
  }
  return null
}

// payload (len-delimited) pertama dari fieldNo pada level paling atas; null kalau tidak ada
function pbField(buf, start, end, fieldNo) {
  let pos = start
  while (pos < end) {
    const t = readVarint(buf, pos, end)
    if (!t) return null
    pos = t[1]
    const field = Math.floor(t[0] / 8)
    const wire = t[0] % 8
    if (wire === 0) {
      const v = readVarint(buf, pos, end)
      if (!v) return null
      pos = v[1]
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else if (wire === 2) {
      const l = readVarint(buf, pos, end)
      if (!l) return null
      pos = l[1]
      if (pos + l[0] > end) return null
      if (field === fieldNo) return buf.subarray(pos, pos + l[0])
      pos += l[0]
    } else {
      return null
    }
  }
  return null
}

// cadangan kalau struktur beda dari dugaan: cari submessage yang mimetype-nya "audio/..." (field 2).
// Field 17 (contextInfo) dilewati supaya VN yang di-quote di dalam stiker tidak salah terambil.
function deepFindAudio(buf, start, end, depth = 0) {
  if (depth > 6) return null
  let pos = start
  while (pos < end) {
    const t = readVarint(buf, pos, end)
    if (!t) return null
    pos = t[1]
    const field = Math.floor(t[0] / 8)
    const wire = t[0] % 8
    if (wire === 0) {
      const v = readVarint(buf, pos, end)
      if (!v) return null
      pos = v[1]
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else if (wire === 2) {
      const l = readVarint(buf, pos, end)
      if (!l) return null
      pos = l[1]
      const e = pos + l[0]
      if (e > end) return null
      if (field !== 17 && l[0] > 20) {
        const mime = pbField(buf, pos, e, 2)
        if (mime && mime.length >= 6 && mime.subarray(0, 6).toString() === 'audio/') return buf.subarray(pos, e)
        const r = deepFindAudio(buf, pos, e, depth + 1)
        if (r) return r
      }
      pos = e
    } else {
      return null
    }
  }
  return null
}

// ringkasan nomor field + panjang (untuk debug), mis. "1:l120 5:l10 13:v"
function listFields(buf, start, end) {
  const out = []
  let pos = start
  while (pos < end && out.length < 40) {
    const t = readVarint(buf, pos, end)
    if (!t) break
    pos = t[1]
    const field = Math.floor(t[0] / 8)
    const wire = t[0] % 8
    if (wire === 0) {
      const v = readVarint(buf, pos, end)
      if (!v) break
      pos = v[1]
      out.push(field + ':v')
    } else if (wire === 1) {
      pos += 8
      out.push(field + ':f64')
    } else if (wire === 5) {
      pos += 4
      out.push(field + ':f32')
    } else if (wire === 2) {
      const l = readVarint(buf, pos, end)
      if (!l) break
      pos = l[1] + l[0]
      out.push(field + ':l' + l[0])
    } else {
      break
    }
  }
  return out.join(' ')
}

// jalur utama: A) 134 -> 1 -> 26 -> 26, B) 26 -> 26. Kalau gagal, pakai pencarian cadangan.
function stickerParts(buf, start, end) {
  const fp = pbField(buf, start, end, AUDIO_STICKER_FIELD)
  let sticker = null
  if (fp) {
    const inner = pbField(fp, 0, fp.length, 1)
    if (inner) sticker = pbField(inner, 0, inner.length, 26)
  }
  if (!sticker) sticker = pbField(buf, start, end, 26)
  return { fp, sticker }
}

function findStickerAudio(buf, start = 0, end = buf.length) {
  const { fp, sticker } = stickerParts(buf, start, end)
  const exact = sticker ? pbField(sticker, 0, sticker.length, STICKER_AUDIO_FIELD) : null
  if (exact) return exact
  if (fp) {
    const r = deepFindAudio(fp, 0, fp.length)
    if (r) return r
  }
  return sticker ? deepFindAudio(sticker, 0, sticker.length) : null
}

// ringkasan struktur pesan stiker masuk, untuk diagnosa
function describeSticker(buf, start, end) {
  const { fp, sticker } = stickerParts(buf, start, end)
  if (!fp && !sticker) return null
  const out = ['Message{' + listFields(buf, start, end) + '}']
  if (fp) out.push('134{' + listFields(fp, 0, fp.length) + '}')
  if (sticker) out.push('sticker{' + listFields(sticker, 0, sticker.length) + '}')
  return out.join(' ')
}

// pohon struktur protobuf untuk diagnosa, mis. 134{1{26{5:"image/webp" 26{2:"audio/ogg; codecs=opus" 7:l32}}}}
function looksLikeMessage(buf, start, end) {
  let pos = start
  while (pos < end) {
    const t = readVarint(buf, pos, end)
    if (!t) return false
    pos = t[1]
    if (Math.floor(t[0] / 8) === 0) return false
    const wire = t[0] % 8
    if (wire === 0) {
      const v = readVarint(buf, pos, end)
      if (!v) return false
      pos = v[1]
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else if (wire === 2) {
      const l = readVarint(buf, pos, end)
      if (!l) return false
      pos = l[1] + l[0]
    } else {
      return false
    }
    if (pos > end) return false
  }
  return pos === end
}

function describeTree(buf, start, end, depth = 0) {
  const out = []
  let pos = start
  while (pos < end && out.length < 30) {
    const t = readVarint(buf, pos, end)
    if (!t) break
    pos = t[1]
    const field = Math.floor(t[0] / 8)
    const wire = t[0] % 8
    if (wire === 0) {
      const v = readVarint(buf, pos, end)
      if (!v) break
      pos = v[1]
      out.push(field + '=' + v[0])
    } else if (wire === 1) {
      pos += 8
      out.push(field + ':f64')
    } else if (wire === 5) {
      pos += 4
      out.push(field + ':f32')
    } else if (wire === 2) {
      const l = readVarint(buf, pos, end)
      if (!l) break
      const s = l[1]
      const e = s + l[0]
      if (e > end) break
      pos = e
      const slice = buf.subarray(s, e)
      if (l[0] > 0 && l[0] <= 60 && slice.every((c) => c >= 32 && c < 127)) {
        out.push(field + ':"' + Buffer.from(slice).toString() + '"')
      } else if (depth < 4 && l[0] > 2 && field !== 17 && looksLikeMessage(buf, s, e)) {
        out.push(field + '{' + describeTree(buf, s, e, depth + 1) + '}')
      } else {
        out.push(field + ':l' + l[0])
      }
    } else {
      break
    }
  }
  return out.join(' ')
}

// bytes AudioMessage dari pesan stiker bersuara: hasil patch decode, field native Baileys (kalau proto-nya
// sudah kenal), atau pindai byte mentah. Pindai mentah tidak bergantung pada nomor field pembungkusnya.
function audioFromMessage(msg) {
  if (!msg) return null
  if (msg.stickerAudioRaw) return msg.stickerAudioRaw
  try {
    const native = msg.audioStickerMessage?.message?.stickerMessage?.audioMessage || msg.stickerMessage?.audioMessage
    if (native) return Buffer.from(proto.Message.AudioMessage.encode(native).finish())
  } catch {}
  try {
    const r = msg.pbRaw
    if (r) {
      const au = findStickerAudio(r, 0, r.length) || (r.includes('image/webp') ? deepFindAudio(r, 0, r.length) : null)
      if (au) return Buffer.from(au)
    }
  } catch {}
  return null
}

// audio stiker yang pernah masuk, per id pesan. Disimpan juga ke disk, supaya tetap ada setelah bot
// di-restart (pesan yang di-quote biasanya tidak membawa audionya)
const STK_RAW_DIR = path.join(__dirname, 'saved_audio', 'stk_raw')
fs.mkdirSync(STK_RAW_DIR, { recursive: true })
const stickerAudioCache = new Map()
const stkFile = (id) => path.join(STK_RAW_DIR, String(id).replace(/[^\w.-]/g, '_') + '.bin')
let stkWrites = 0

function pruneStickerRaw(max = 500) {
  if (++stkWrites % 50 !== 0) return
  try {
    const files = fs.readdirSync(STK_RAW_DIR)
      .map((f) => ({ f, t: fs.statSync(path.join(STK_RAW_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    for (const x of files.slice(max)) fs.unlinkSync(path.join(STK_RAW_DIR, x.f))
  } catch {}
}

function cacheStickerAudio(id, raw) {
  if (!id || !raw) return
  stickerAudioCache.set(id, raw)
  if (stickerAudioCache.size > 200) stickerAudioCache.delete(stickerAudioCache.keys().next().value)
  try {
    fs.writeFileSync(stkFile(id), raw)
    pruneStickerRaw()
  } catch {}
}

function getCachedStickerAudio(id) {
  if (!id) return null
  const hit = stickerAudioCache.get(id)
  if (hit) return hit
  try {
    const f = stkFile(id)
    if (fs.existsSync(f)) {
      const raw = fs.readFileSync(f)
      stickerAudioCache.set(id, raw)
      return raw
    }
  } catch {}
  return null
}
 
// Cache audio yang dikirim bot sendiri agar bisa disimpan lagi dengan .sa saat di-reply.
const OUT_AUDIO_DIR = path.join(__dirname, 'saved_audio', 'outgoing_cache')
fs.mkdirSync(OUT_AUDIO_DIR, { recursive: true })
function outgoingAudioFile(id) {
  return path.join(OUT_AUDIO_DIR, String(id).replace(/[^\\w.-]/g, '_') + '.bin')
}
function cacheOutgoingAudio(id, buffer) {
  if (!id || !buffer?.length) return
  try {
    fs.writeFileSync(outgoingAudioFile(id), buffer)
    const files = fs.readdirSync(OUT_AUDIO_DIR)
      .map((name) => ({ name, time: fs.statSync(path.join(OUT_AUDIO_DIR, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time)
    for (const old of files.slice(200)) fs.unlinkSync(path.join(OUT_AUDIO_DIR, old.name))
  } catch (err) {
    console.error('[OUT AUDIO CACHE] gagal:', err.message)
  }
}
function getCachedOutgoingAudio(id) {
  if (!id) return null
  try {
    const file = outgoingAudioFile(id)
    return fs.existsSync(file) ? fs.readFileSync(file) : null
  } catch { return null }
}

const OUT_STICKER_DIR = path.join(__dirname, 'saved_audio', 'outgoing_stickers')
fs.mkdirSync(OUT_STICKER_DIR, { recursive: true })
function outgoingStickerFile(id) {
  return path.join(OUT_STICKER_DIR, String(id).replace(/[^\\w.-]/g, '_') + '.webp')
}
function cacheOutgoingSticker(id, buffer) {
  if (!id || !buffer?.length) return
  try {
    fs.writeFileSync(outgoingStickerFile(id), buffer)
    const files = fs.readdirSync(OUT_STICKER_DIR).map((name) => ({ name, time: fs.statSync(path.join(OUT_STICKER_DIR, name)).mtimeMs })).sort((a, b) => b.time - a.time)
    for (const old of files.slice(200)) fs.unlinkSync(path.join(OUT_STICKER_DIR, old.name))
  } catch (err) { console.error('[OUT STICKER CACHE] gagal:', err.message) }
}
function getCachedOutgoingSticker(id) {
  if (!id) return null
  try { const file = outgoingStickerFile(id); return fs.existsSync(file) ? fs.readFileSync(file) : null } catch { return null }
}

let decodePatched = false
function patchDecodeForAudioSticker() {
  if (decodePatched) return
  const orig = proto.Message.decode
  proto.Message.decode = function (reader, length, ...rest) {
    let buf = reader
    let start = 0
    let end = length === undefined ? reader && reader.length : length
    if (reader && reader.buf && typeof reader.pos === 'number') {
      buf = reader.buf
      start = reader.pos
      end = length === undefined ? reader.len : reader.pos + length
    }
    const msg = orig.call(this, reader, length, ...rest)
    try {
      if (buf && buf.buffer instanceof ArrayBuffer && msg) {
        Object.defineProperty(msg, 'pbRaw', { value: Buffer.from(buf.buffer, buf.byteOffset + start, end - start), enumerable: false })
      }
    } catch {}
    try {
      if (buf && msg) {
        const dump = describeSticker(buf, start, end)
        if (dump) {
          Object.defineProperty(msg, 'stickerDump', { value: dump, enumerable: false })
          const au = findStickerAudio(buf, start, end)
          if (au) Object.defineProperty(msg, 'stickerAudioRaw', { value: Buffer.from(au), enumerable: false })
        }
      }
    } catch {}
    return msg
  }
  decodePatched = true
}

async function hasAudioStream(file) {
  try {
    const { stdout } = await execFileP('ffprobe', [
      '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file,
    ])
    return stdout.trim().length > 0
  } catch {
    return false
  }
}

// sisi terpanjang video (px); 0 kalau gagal dibaca
async function videoMaxSide(file) {
  try {
    const { stdout } = await execFileP('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
    ])
    return Math.max(...stdout.trim().split(',').map(Number)) || 0
  } catch {
    return 0
  }
}

// ambil audio dari video -> OGG Opus (opsi ffmpeg ini wajib, kalau tidak audionya tidak bisa diputar)
async function extractAudio(inputPath, sec = 0) {
  const out = path.join(TMP, crypto.randomUUID() + '.mp3')
  const args = ['-i', inputPath, '-vn']
  if (sec > 0) args.push('-t', String(sec))
  args.push('-map', '0:a:0', '-c:a', 'libmp3lame', '-q:a', '2', out)
  await runFfmpeg(args)
  return out
}

async function audioToOggOpus(inputPath) {
  const out = path.join(TMP, crypto.randomUUID() + '.ogg')
  await runFfmpeg(['-i', inputPath, '-vn', '-map', '0:a:0', '-c:a', 'libopus', '-ac', '1', '-ar', '48000', '-vbr', 'on', '-compression_level', '10', '-frame_duration', '20', '-avoid_negative_ts', 'make_zero', out])
  return out
}

// Konversi audio hasil ekstraksi stiker menjadi MP3 untuk dikirim.
async function audioToMp3(inputPath) {
  const out = path.join(TMP, crypto.randomUUID() + '.mp3')
  await runFfmpeg([
    '-i', inputPath, '-vn', '-codec:a', 'libmp3lame', '-q:a', '2', out,
  ])
  return out
}

async function sendSoundSticker(sock, from, m, webpBuf, audioPath, sec, animated = true) {
  patchEncodeForAudioSticker()
  const upload = sock.waUploadToServer
  let oggPath
  try {
    oggPath = await audioToOggOpus(audioPath)
    const st = await prepareWAMessageMedia({ sticker: webpBuf }, { upload })
    const au = await prepareWAMessageMedia({ audio: fs.readFileSync(oggPath), mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds: sec }, { upload })
    const stickerMsg = st.stickerMessage
    const audioMsg = au.audioMessage
    stickerMsg.isAnimated = animated
    stickerMsg.contextInfo = { stanzaId: m.key.id, participant: m.key.participant || m.key.remoteJid, quotedMessage: m.message }
    const stickerBytes = Buffer.from(proto.Message.StickerMessage.encode(stickerMsg).finish())
    const audioBytes = Buffer.from(proto.Message.AudioMessage.encode(audioMsg).finish())
    const stickerWithAudio = Buffer.concat([stickerBytes, lenField(STICKER_AUDIO_FIELD, audioBytes)])
    const innerMessage = lenField(26, stickerWithAudio)
    const futureProof = lenField(1, innerMessage)
    const messageId = (generateMessageIDV2 || generateMessageID)(sock.user?.id)
    await sock.relayMessage(from, { rawAudioSticker: futureProof }, { messageId })
    cacheOutgoingSticker(messageId, webpBuf)
  } finally { cleanup([oggPath]) }
}

// ---------- .sa: simpan audio, lalu gambar + audio -> stiker bersuara ----------
const AUDIO_DIR = path.join(__dirname, 'saved_audio')
fs.mkdirSync(AUDIO_DIR, { recursive: true })
// Arsip audio dipisah per pengguna (di grup memakai JID pengirim).
function savedAudioDir(m) {
  const who = m.key.participant || m.key.remoteJid
  const safe = String(who).replace(/[^\w.-]/g, '_')
  const dir = path.join(AUDIO_DIR, safe)
  fs.mkdirSync(dir, { recursive: true })
  // Migrasikan file satu-slot versi lama agar audio yang sudah tersimpan tetap bisa dipakai.
  const legacy = path.join(AUDIO_DIR, safe + '.ogg')
  if (fs.existsSync(legacy) && !fs.readdirSync(dir).some((f) => f.endsWith('.ogg'))) {
    fs.renameSync(legacy, path.join(dir, 'audio-legacy-' + Date.now() + '.ogg'))
  }
  return dir
}

function savedAudioFiles(m) {
  return fs.readdirSync(savedAudioDir(m))
    .filter((f) => /^audio-[\w-]+\.(?:mp3|ogg)$/.test(f))
    .map((name) => {
      const file = path.join(savedAudioDir(m), name)
      let label = ''
      try { label = JSON.parse(fs.readFileSync(file + '.json', 'utf8')).label || '' } catch {}
      return { name, file, label, time: fs.statSync(file).mtimeMs }
    })
    .sort((a, b) => b.time - a.time)
}

async function handleAudioRename(sock, m, from, text) {
  const reply = (message) => sock.sendMessage(from, { text: message }, { quoted: m })
  const parts = text.trim().split(/\s+/)
  const number = Number(parts[1])
  const label = parts.slice(2).join(' ').trim()
  const files = savedAudioFiles(m)
  if (!files.length) return reply('Belum ada audio tersimpan.')
  if (!/^\d+$/.test(parts[1] || '') || number < 1 || number > files.length || !label) {
    return reply('Cara pakai: .rn nomor Nama Audio\nContoh: .rn 1 Lagu favorit')
  }
  try {
    fs.writeFileSync(files[number - 1].file + '.json', JSON.stringify({ label: label.slice(0, 80) }), 'utf8')
    return reply('✅ Nama audio nomor ' + number + ' diubah menjadi: ' + label.slice(0, 80))
  } catch (err) {
    console.error('.rn gagal:', err)
    return reply('❌ Gagal mengganti nama audio.')
  }
}

async function handleAudioList(sock, m, from, text) {
  const reply = (message) => sock.sendMessage(from, { text: message }, { quoted: m })
  const files = savedAudioFiles(m)
  if (!files.length) return reply('Belum ada audio tersimpan. Reply audio/VN dengan .sa dulu.')
  const arg = text.trim().split(/\s+/)[1]
  if (arg !== undefined) {
    if (!/^\d+$/.test(arg) || Number(arg) < 1 || Number(arg) > files.length) {
      return reply('Nomor audio tidak valid. Ketik .la untuk melihat daftar.')
    }
    const selected = files[Number(arg) - 1]
    let mp3Path
    try {
      mp3Path = selected.file.endsWith('.mp3') ? selected.file : await audioToMp3(selected.file)
      return await sock.sendMessage(from, { audio: fs.readFileSync(mp3Path), mimetype: 'audio/mpeg', ptt: false }, { quoted: m })
    } finally { if (mp3Path && mp3Path !== selected.file) cleanup([mp3Path]) }
  }
  const lines = files.map((f, i) => {
    const d = new Date(f.time).toLocaleString('id-ID')
    return `${i + 1}. ${f.label || 'Audio ' + (i + 1)} · ${d}`
  })
  return reply('🎵 AUDIO TERSIMPAN (terbaru nomor 1)\n' + lines.join('\n') + '\n\nKetik .la nomor untuk mengirim audio.')
}

async function handleAudioDelete(sock, m, from, text) {
  const reply = (message) => sock.sendMessage(from, { text: message }, { quoted: m })
  const files = savedAudioFiles(m)
  if (!files.length) return reply('Belum ada audio tersimpan.')
  const arg = text.trim().split(/\s+/)[1]
  if (arg === undefined || !/^\d+$/.test(arg) || Number(arg) < 1 || Number(arg) > files.length) {
    return reply('Nomor audio tidak valid. Ketik .la untuk melihat daftar, lalu .lah nomor untuk menghapus.')
  }
  const selected = files[Number(arg) - 1]
  try {
    fs.unlinkSync(selected.file)
    if (fs.existsSync(selected.file + '.json')) fs.unlinkSync(selected.file + '.json')
    return reply('🗑️ Audio nomor ' + arg + ' berhasil dihapus. Sisa ' + (files.length - 1) + ' audio.\nKetik .la untuk melihat daftar terbaru.')
  } catch (err) {
    console.error('.lah gagal:', err)
    return reply('❌ Gagal menghapus audio: ' + (err.message || err))
  }
}

async function mediaDuration(file) {
  try {
    const { stdout } = await execFileP('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
    ])
    return parseFloat(stdout) || 0
  } catch {
    return 0
  }
}

async function downloadContentBuffer(content, type) {
  if (!content) throw new Error('Data media tidak ditemukan di pesan.')
  const stream = await downloadContentFromMessage(content, type)
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  const buffer = Buffer.concat(chunks)
  if (!buffer.length) throw new Error('Media kosong setelah diunduh.')
  return buffer
}

function unwrapMessageContent(message) {
  let current = message
  for (let i = 0; i < 8 && current; i++) {
    const next = current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message
    if (!next) break
    current = next
  }
  return current || {}
}

async function handleSa(sock, m, from, msg, text) {
  const reply = (text) => sock.sendMessage(from, { text }, { quoted: m })
  const commandMsg = unwrapMessageContent(msg)
  const ctx = msg.extendedTextMessage?.contextInfo || commandMsg.extendedTextMessage?.contextInfo
  let mediaMsg = null
  let target = null

  if (commandMsg.imageMessage || commandMsg.stickerMessage || commandMsg.audioMessage ||
      commandMsg.documentMessage?.mimetype?.startsWith('audio/')) {
    mediaMsg = m
    target = commandMsg
  } else if (ctx?.quotedMessage) {
    target = unwrapMessageContent(ctx.quotedMessage)
    mediaMsg = {
      key: { remoteJid: from, id: ctx.stanzaId, participant: ctx.participant, fromMe: !!ctx.fromMe },
      message: ctx.quotedMessage,
    }
  }

  const isAudio = !!(target?.audioMessage || target?.documentMessage?.mimetype?.startsWith('audio/'))
  const isImage = !!target?.imageMessage
  const cachedQuotedSticker = ctx?.stanzaId ? getCachedOutgoingSticker(ctx.stanzaId) : null
  const isSticker = !!target?.stickerMessage || !!cachedQuotedSticker
  const isVisual = isImage || isSticker
  if (!mediaMsg || (!isAudio && !isVisual)) {
    return reply('Cara pakai .sa:\n1. Reply audio/VN dengan .sa untuk menyimpan audio\n2. Reply gambar/stiker biasa dengan .sa untuk membuat stiker bersuara\nPastikan media bukan pesan sekali lihat.')
  }

  const audioFiles = savedAudioFiles(m)
  const arg = (text || '').trim().split(/\s+/)[1]
  if (isVisual && !audioFiles.length) return reply('Belum ada audio tersimpan. Reply audio dengan .sa dulu untuk menyimpannya.')
  if (isVisual && arg === undefined) {
    const lines = audioFiles.map((f, i) => (i + 1) + '. ' + (f.label || 'Audio ' + (i + 1)))
    return reply('🎵 PILIH AUDIO UNTUK STIKER\n' + lines.join('\n') + '\n\nBalas stiker ini dengan .sa nomor\nContoh: .sa 2')
  }
  if (isVisual && (!/^\d+$/.test(arg) || Number(arg) < 1 || Number(arg) > audioFiles.length)) return reply('Nomor audio tidak valid. Ketik .la untuk melihat daftar, lalu reply stiker dengan .sa nomor.')
  const saved = isVisual ? audioFiles[Number(arg) - 1].file : null

  let inputPath, webpPath, tmpAudio
  try {
    const mediaContent = isAudio
      ? (target.audioMessage || target.documentMessage)
      : (target.imageMessage || target.stickerMessage)
    const mediaType = isAudio
      ? (target.audioMessage ? 'audio' : 'document')
      : (isSticker ? 'sticker' : 'image')
    let buffer = isAudio ? getCachedOutgoingAudio(ctx?.stanzaId) : (isSticker ? getCachedOutgoingSticker(ctx?.stanzaId) : null)
    if (!buffer) {
      try {
        buffer = await downloadContentBuffer(mediaContent, mediaType)
      } catch (directErr) {
        console.error('.sa direct download gagal:', directErr.message)
        // Fallback untuk pesan media yang masih memiliki URL pada objek pesan lengkap.
        if (!mediaMsg.key?.id || !mediaMsg.message) throw directErr
        buffer = await downloadMediaMessage(mediaMsg, 'buffer', {}, {
          reuploadRequest: sock.updateMediaMessage,
        })
      }
    }
    if (!buffer?.length) throw new Error('Media kosong atau URL media tidak tersedia pada pesan kutipan.')

    if (isAudio) {
      inputPath = path.join(TMP, crypto.randomUUID() + '.bin')
      fs.writeFileSync(inputPath, buffer)
      tmpAudio = await extractAudio(inputPath)
      const savedFile = path.join(savedAudioDir(m), 'audio-' + Date.now() + '-' + crypto.randomUUID().slice(0, 8) + '.mp3')
      fs.copyFileSync(tmpAudio, savedFile)
      const d = await mediaDuration(savedFile)
      const count = savedAudioFiles(m).length
      return reply('✅ Audio tersimpan sebagai Audio ' + count + ' (' + d.toFixed(1) + ' detik).\nKetik .la untuk daftar, lalu .rn nomor Nama untuk mengganti namanya.')
    }

    await reply('⏳ Bikin stiker bersuara...')
    inputPath = path.join(TMP, crypto.randomUUID() + (isSticker ? '.webp' : '.jpg'))
    fs.writeFileSync(inputPath, buffer)
    webpPath = isSticker ? inputPath : await toWebp(inputPath, false)
    const finalBuf = isVideo ? fs.readFileSync(webpPath) : await addExif(webpPath)
    const sec = Math.max(1, Math.ceil(await mediaDuration(saved)))
    await sendSoundSticker(sock, from, m, finalBuf, saved, sec, false)
  } catch (err) {
    console.error('.sa gagal:', err)
    const detail = String(err?.message || err).replace(/\s+/g, ' ').slice(0, 350)
    await reply((isAudio ? '❌ Gagal menyimpan audio' : '❌ Gagal bikin stiker bersuara') + '\nPenyebab: ' + detail)
  } finally {
    cleanup([inputPath, webpPath, tmpAudio])
  }
}

async function handleStickerAudio(sock, m, from, msg) {
  const reply = (text) => sock.sendMessage(from, { text }, { quoted: m })
  const ctx = msg.extendedTextMessage?.contextInfo
  const q = ctx?.quotedMessage
  if (!q) return reply('Reply stiker bersuara dengan .a')

  // audio dari pesan yang di-quote, atau dari arsip saat stikernya dulu masuk ke bot
  const raw = audioFromMessage(q) || getCachedStickerAudio(ctx.stanzaId)
  const looksSticker = q.stickerMessage || q.audioStickerMessage || (q.pbRaw && q.pbRaw.includes('image/webp'))
  if (!raw && !looksSticker) return reply('Reply stiker bersuara dengan .a')
  if (!raw) {
    const tree = q.pbRaw ? describeTree(q.pbRaw, 0, q.pbRaw.length) : Object.keys(q).join(', ')
    console.log('[.a] audio tidak ketemu di quote. struktur:', tree)
    return reply(
      '❌ Audio stiker ini tidak terbaca.\n' +
      'Kalau stikernya memang bersuara: kirim / forward stikernya ke bot dulu (supaya audionya tersimpan), ' +
      'lalu reply stiker itu dengan .a\n\nStruktur: ' + tree.slice(0, 500)
    )
  }
  cacheStickerAudio(ctx.stanzaId, raw)

  let inputPath, mp3Path
  try {
    await reply('⏳ Ambil audio stiker...')
    const audioMsg = proto.Message.AudioMessage.decode(raw)
    const buffer = await downloadContentBuffer(audioMsg, 'audio')
    inputPath = path.join(TMP, crypto.randomUUID() + '.bin')
    fs.writeFileSync(inputPath, buffer)
    mp3Path = await audioToMp3(inputPath)
    const outAudio = fs.readFileSync(mp3Path)
    const sentAudio = await sock.sendMessage(from, { audio: outAudio, mimetype: 'audio/mpeg' }, { quoted: m })
    cacheOutgoingAudio(sentAudio?.key?.id, outAudio)
  } catch (err) {
    console.error('.a gagal:', err)
    await reply('❌ Gagal ambil audio dari stiker.\nPenyebab: ' + String(err?.message || err).replace(/\\s+/g, ' ').slice(0, 350))
  } finally {
    cleanup([inputPath, mp3Path])
  }
}

// ---------- .sj: reply stiker bersuara -> stiker biasa ----------
async function handleStickerJpeg(sock, m, from, msg) {
  const reply = (text) => sock.sendMessage(from, { text }, { quoted: m })
  const ctx = msg.extendedTextMessage?.contextInfo
  const q = ctx?.quotedMessage
  if (!q) return reply('Reply stiker bersuara dengan .sj')

  let stickerMsg = q.stickerMessage || q.audioStickerMessage?.message?.stickerMessage || null
  if (!stickerMsg && q.pbRaw) {
    try {
      const parts = stickerParts(q.pbRaw, 0, q.pbRaw.length)
      if (parts.sticker) stickerMsg = proto.Message.StickerMessage.decode(parts.sticker)
    } catch (err) {
      console.error('[.sj] gagal membaca data stiker:', err.message)
    }
  }
  if (!stickerMsg) return reply('❌ Data gambar stiker tidak terbaca. Pastikan reply langsung ke stiker bersuara.')

  try {
    await reply('⏳ Mengambil gambar stiker...')
    const quotedMsg = {
      key: {
        remoteJid: from,
        id: ctx.stanzaId,
        participant: ctx.participant,
        fromMe: false,
      },
      message: { stickerMessage: stickerMsg },
    }
    const webp = await downloadMediaMessage(quotedMsg, 'buffer', {}, {
      reuploadRequest: sock.updateMediaMessage,
    })
    if (!webp || !webp.length) throw new Error('media stiker kosong')
    const sentSticker = await sock.sendMessage(from, { sticker: webp }, { quoted: m })
    cacheOutgoingSticker(sentSticker?.key?.id, webp)
  } catch (err) {
    console.error('.sj gagal:', err)
    await reply('❌ Gagal mengambil gambar stiker. Coba forward stiker itu ke bot, lalu reply dengan .sj.')
  }
}

// Kirim WebP video sebagai StickerMessage animasi, bukan stiker statis.
async function sendAnimatedSticker(sock, from, m, webpBuf) {
  const media = await prepareWAMessageMedia({ sticker: webpBuf }, { upload: sock.waUploadToServer })
  const stickerMsg = media.stickerMessage
  stickerMsg.isAnimated = true
  stickerMsg.contextInfo = {
    stanzaId: m.key.id,
    participant: m.key.participant || m.key.remoteJid,
    quotedMessage: m.message,
  }
  const messageId = (generateMessageIDV2 || generateMessageID)(sock.user?.id)
  await sock.relayMessage(from, { stickerMessage: stickerMsg }, { messageId })
  cacheOutgoingSticker(messageId, webpBuf)
  return { key: { id: messageId } }
}

// ---------- stiker ----------
async function handleSticker(sock, m, from, msg) {
  const quoted = msg.extendedTextMessage?.contextInfo?.quotedMessage
  let mediaMsg = null

  if (msg.imageMessage || msg.videoMessage) {
    mediaMsg = m
  } else if (quoted) {
    mediaMsg = {
      key: {
        remoteJid: from,
        id: msg.extendedTextMessage.contextInfo.stanzaId,
        participant: msg.extendedTextMessage.contextInfo.participant,
        fromMe: false,
      },
      message: quoted,
    }
  }

  const target = mediaMsg?.message
  const isImage = !!target?.imageMessage
  const isVideo = !!target?.videoMessage
  if (!isImage && !isVideo) {
    return sock.sendMessage(from, { text: 'Kirim/reply gambar atau video dengan .s' }, { quoted: m })
  }

  let inputPath, webpPath, audioPath, smallPath
  try {
    await sock.sendMessage(from, { text: '⏳ Bikin stiker...' }, { quoted: m })
    const buffer = await downloadMediaMessage(mediaMsg, 'buffer', {}, {
      reuploadRequest: sock.updateMediaMessage,
    })
    const ext = isVideo ? 'mp4' : 'jpg'
    inputPath = path.join(TMP, crypto.randomUUID() + '.' + ext)
    fs.writeFileSync(inputPath, buffer)

    // Gunakan durasi penuh sumber. Bot tidak memasang batas 10 detik.
    let sec = isVideo ? Math.max(1, Math.ceil((await mediaDuration(inputPath)) || Number(target.videoMessage.seconds) || 1)) : 0

    // Video besar (mis. 1080p) dikecilkan sekali di awal, supaya estimasi dan encode berikutnya
    // tidak perlu membaca ulang video besar berkali-kali. Audio tetap diambil dari video asli.
    let webpSrc = inputPath
    if (isVideo && (await videoMaxSide(inputPath)) > 640) {
      try {
        smallPath = path.join(TMP, crypto.randomUUID() + '.mp4')
        await runFfmpeg([
          '-i', inputPath, '-an',
          '-vf', 'scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=15',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', smallPath,
        ])
        webpSrc = smallPath
      } catch (err) {
        console.error('Pre-shrink gagal, pakai video asli:', err.message)
        webpSrc = inputPath
      }
    }

    // Pilih setelan lewat estimasi dari 3 potongan pendek (awal, tengah, akhir), supaya adil untuk
    // video yang makin berat di akhir. Isi gambar selalu penuh 512 px; yang diturunkan duluan adalah
    // kualitas dan fps. Durasi tidak pernah dikurangi: video lebih panjang dari batas WhatsApp
    // langsung diproses dari awal sampai batas itu, tanpa ditolak dan tanpa pesan apa pun.
    // FPS video selalu 30; ukuran file dikendalikan lewat kualitas dan resolusi.
    const ladder = isVideo
      ? [[70, 30, 512], [50, 30, 512], [40, 30, 512], [30, 30, 512], [20, 30, 512],
         [20, 30, 480], [15, 30, 448], [10, 30, 400], [10, 30, 360]]
      : [[70, 15, 512]]
    let lvIdx = 0
    if (isVideo) {
      const c = Math.min(0.8, sec / 3)
      const starts = [0, Math.max(0, (sec - c) / 2), Math.max(0, sec - c)]
      const estimate = async (lv) => {
        let total = 0
        for (const st of starts) {
          const p = await toWebp(webpSrc, true, lv[0], lv[1], c, lv[2], 2, st)
          total += fs.statSync(p).size
          cleanup([p])
        }
        return (total / (c * starts.length)) * sec
      }
      // binary search: setelan berkualitas tertinggi yang estimasinya muat
      let lo = 0
      let hi = ladder.length - 1
      let found = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        const est = await estimate(ladder[mid])
        if (est <= MAX_STICKER_BYTES * 0.9) { found = mid; hi = mid - 1 } else { lo = mid + 1 }
      }
      // kalau semua setelan masih kebesaran, pakai yang terendah (durasi tetap utuh)
      lvIdx = found >= 0 ? found : ladder.length - 1
    }
    let [q, fps, size] = ladder[lvIdx]

    webpPath = await toWebp(webpSrc, isVideo, q, fps, 0, size)
    let finalBuf = isVideo ? fs.readFileSync(webpPath) : await addExif(webpPath)

    // jaring pengaman 1: estimasi meleset -> turunkan kualitas satu tingkat (durasi tetap)
    while (isVideo && finalBuf.length > MAX_STICKER_BYTES && lvIdx < ladder.length - 1) {
      lvIdx++
      ;[q, fps, size] = ladder[lvIdx]
      cleanup([webpPath])
      webpPath = await toWebp(webpSrc, isVideo, q, fps, 0, size)
      finalBuf = isVideo ? fs.readFileSync(webpPath) : await addExif(webpPath)
    }

    // jaring pengaman 2: usaha terakhir (isi gambar & fps dikecilkan). Kalau tetap besar, stiker
    // tetap dikirim apa adanya, durasi tidak dipotong dan tidak gagal gara-gara ukuran.
    if (isVideo && finalBuf.length > MAX_STICKER_BYTES) {
      cleanup([webpPath])
      ;[q, fps, size] = [10, 30, 360]
      webpPath = await toWebp(webpSrc, isVideo, q, fps, 0, size)
      finalBuf = isVideo ? fs.readFileSync(webpPath) : await addExif(webpPath)
    }
    if (finalBuf.length > MAX_STICKER_BYTES) {
      console.warn(`[STIKER] masih ${finalBuf.length}B (di atas batas ${MAX_STICKER_BYTES}B), tetap dikirim`)
    }
    if (isVideo) console.log(`[STIKER] durasi=${sec}s q=${q} fps=${fps} ukuran=${finalBuf.length}B`)

    // video bersuara -> kirim sebagai stiker bersuara; kalau gagal, jatuh ke stiker biasa
    if (isVideo && (await hasAudioStream(inputPath))) {
      try {
        audioPath = await extractAudio(inputPath)
        await sendSoundSticker(sock, from, m, finalBuf, audioPath, sec)
        return
      } catch (err) {
        console.error('Stiker bersuara gagal, kirim stiker biasa:', err)
        await sock.sendMessage(from, { text: '⚠️ Stiker bersuara gagal, dikirim tanpa suara.' }, { quoted: m })
      }
    }

    if (isVideo) {
      await sendAnimatedSticker(sock, from, m, finalBuf)
    } else {
      const sentSticker = await sock.sendMessage(from, { sticker: finalBuf }, { quoted: m })
      cacheOutgoingSticker(sentSticker?.key?.id, finalBuf)
    }
  } catch (err) {
    console.error('Gagal bikin stiker:', err)
    await sock.sendMessage(from, { text: '❌ Gagal bikin stiker' }, { quoted: m })
  } finally {
    cleanup([inputPath, webpPath, audioPath, smallPath])
  }
}

// ---------- TikTok ----------
async function handleTikTok(sock, m, from, text, audioOnly) {
  const match = text.match(TT_REGEX)
  if (!match) {
    return sock.sendMessage(from, { text: 'Kirim linknya juga, contoh: .tt https://vt.tiktok.com/xxxx' }, { quoted: m })
  }

  const url = match[0].replace(/[),.]+$/, '')
  const base = path.join(TMP, crypto.randomUUID())
  const files = []
  const findOutput = () => fs.readdirSync(TMP)
    .filter((f) => f.startsWith(path.basename(base) + '.'))
    .map((f) => path.join(TMP, f))
  const detail = (err) => {
    const raw = [err?.stderr, err?.stdout, err?.message].filter(Boolean).join('\n')
    return raw.split('\n').map((x) => x.trim()).filter(Boolean).slice(-5).join('\n').slice(0, 900)
  }

  try {
    await sock.sendMessage(from, { text: '⏳ Lagi download TikTok...' }, { quoted: m })

    if (audioOnly) {
      await ytdlp(['--referer', 'https://www.tiktok.com/', '-x', '--audio-format', 'mp3', '-o', base + '.%(ext)s', url])
      const out = findOutput().find((f) => f.toLowerCase().endsWith('.mp3'))
      if (!out) throw new Error('yt-dlp selesai tetapi file MP3 tidak ditemukan')
      files.push(out)
      await sock.sendMessage(from, { audio: fs.readFileSync(out), mimetype: 'audio/mpeg' }, { quoted: m })
      return
    }

    // Coba unduh video; nama ekstensi mengikuti hasil yt-dlp agar tidak salah membaca file.
    try {
      await ytdlp([
        '--referer', 'https://www.tiktok.com/', '--user-agent',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        '-f', 'bv*[ext=mp4]+ba/b[ext=mp4]/b',
        '--merge-output-format', 'mp4', '-o', base + '.%(ext)s', url,
      ])
      const out = findOutput().find((f) => /\.(mp4|mkv|webm)$/i.test(f))
      if (out) {
        files.push(...findOutput())
        const buf = fs.readFileSync(out)
        if (detectKind(buf) === 'mp4') {
          await sock.sendMessage(from, { video: buf }, { quoted: m })
          return
        }
      }
    } catch (err) {
      console.error('[TT] download video gagal:', detail(err))
    }

    // Fallback untuk postingan foto/slide TikTok.
    const info = JSON.parse(await ytdlp(['--referer', 'https://www.tiktok.com/', '-J', url]))
    const entries = info.entries?.length ? info.entries : [info]
    const images = entries.map((e) => e.url || e.thumbnail).filter(Boolean)
    if (!images.length) throw new Error('yt-dlp tidak menemukan video atau foto pada postingan')
    for (let i = 0; i < images.length; i++) {
      const buf = await fetchBuffer(images[i], { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.tiktok.com/' })
      await sendMedia(sock, from, m, buf, i === 0 ? info.title || '' : '')
    }
  } catch (err) {
    const why = detail(err) || err.message || 'penyebab tidak diketahui'
    console.error('[TT] gagal:', why)
    await sock.sendMessage(from, {
      text: '❌ TikTok gagal diunduh. Detail: ' + why,
    }, { quoted: m })
  } finally {
    cleanup([...new Set([...files, ...findOutput()])])
  }
}

// ---------- X / Twitter ----------
async function handleX(sock, m, from, text) {
  const match = text.match(X_REGEX)
  if (!match) {
    return sock.sendMessage(from, { text: 'Kirim linknya juga, contoh: .x https://x.com/user/status/123' }, { quoted: m })
  }

  try {
    await sock.sendMessage(from, { text: '⏳ Lagi ambil postingan X...' }, { quoted: m })

    const res = await fetch(`https://api.fxtwitter.com/status/${match[1]}`, {
      headers: { 'User-Agent': 'ZenoBot/1.0' },
    })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const tweet = (await res.json()).tweet
    if (!tweet) throw new Error('postingan tidak ditemukan')

    const items = tweet.media?.all || []
    if (!items.length) {
      return sock.sendMessage(from, { text: 'Postingan ini tidak punya video, GIF, atau gambar.' }, { quoted: m })
    }

    const caption = (tweet.text || '').slice(0, 1000)
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      const buf = await fetchBuffer(item.url)
      await sendMedia(sock, from, m, buf, i === 0 ? caption : '', item.type === 'gif')
    }
  } catch (err) {
    console.error('X error:', err)
    await sock.sendMessage(from, { text: '❌ Gagal download dari X. Pastikan postingannya publik.' }, { quoted: m })
  }
}

// ---------- Pinterest ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

// cari objek pin utama (id cocok) di JSON halaman, supaya tidak salah ambil pin "terkait"
function findPinNode(node, pinId, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 30) return null
  if (!Array.isArray(node) && String(node.id) === pinId && JSON.stringify(node).includes('pinimg')) return node
  for (const v of Array.isArray(node) ? node : Object.values(node)) {
    const r = findPinNode(v, pinId, depth + 1)
    if (r) return r
  }
  return null
}

// baca halaman pin -> { caption, gif, mp4, images[] }
async function readPinPage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const html = await res.text()
  const pinId = (res.url.match(/\/pin\/(\d+)/) || html.match(/\/pin\/(\d+)/))?.[1]

  let scope = ''
  if (pinId) {
    for (const sc of html.matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
      try {
        const node = findPinNode(JSON.parse(sc[1]), pinId)
        if (node) { scope = JSON.stringify(node); break }
      } catch {}
    }
  }
  const find = (re) => scope.match(re)?.[0] || null

  const og = getMeta(html, 'og:image')
  const images = [
    find(/https:\/\/i\.pinimg\.com\/originals\/[^"\\\s]+\.(?:jpg|jpeg|png|webp)/),
    og && og.replace(/pinimg\.com\/\d+x\//, 'pinimg.com/originals/'),
    og,
  ].filter((v, i, a) => v && a.indexOf(v) === i)

  return {
    caption: getMeta(html, 'og:title') || '',
    gif: find(/https:\/\/i\.pinimg\.com\/[^"\\\s]+\.gif/),
    mp4: find(/https:\/\/v\d*\.pinimg\.com\/[^"\\\s]+\.mp4/),
    images,
  }
}

async function handlePinterest(sock, m, from, text) {
  const match = text.match(PIN_REGEX)
  if (!match) {
    return sock.sendMessage(from, { text: 'Kirim linknya juga, contoh: .pin https://pin.it/xxxx' }, { quoted: m })
  }

  const url = match[0]
  const base = path.join(TMP, crypto.randomUUID())
  const prefix = path.basename(base) + '.'

  // coba tiap URL sampai ada yang berhasil diunduh & dikirim
  const sendFrom = async (urls, caption, asGif = false) => {
    for (const u of urls) {
      try {
        await sendMedia(sock, from, m, await fetchBuffer(u), caption, asGif)
        return true
      } catch (err) {
        console.error('[PIN] gagal ambil', u, '-', err.message)
      }
    }
    return false
  }

  try {
    await sock.sendMessage(from, { text: '⏳ Lagi ambil pin...' }, { quoted: m })

    const page = await readPinPage(url).catch((err) => {
      console.error('[PIN] baca halaman gagal:', err.message)
      return null
    })
    const caption = page?.caption || ''

    // 1. GIF dulu (supaya tetap animasi GIF, bukan video biasa)
    if (page?.gif && (await sendFrom([page.gif], caption, true))) return

    // 2. video lewat yt-dlp
    try {
      const out = await ytdlp(['--print', '%(title)s', '--no-simulate', '-f', 'mp4/best', '-o', base + '.%(ext)s', url])
      const got = fs.readdirSync(TMP).filter((f) => f.startsWith(prefix))
      if (got.length) {
        const buf = fs.readFileSync(path.join(TMP, got[0]))
        if (detectKind(buf)) {
          const title = out.trim().split('\n')[0]
          await sendMedia(sock, from, m, buf, title && title !== 'NA' ? title : caption)
          return
        }
      }
    } catch (err) {
      console.error('[PIN] yt-dlp gagal:', err.message.split('\n')[0])
    }

    // 3. mp4 langsung dari halaman, 4. foto (kualitas asli dulu)
    if (page?.mp4 && (await sendFrom([page.mp4], caption))) return
    if (page && (await sendFrom(page.images, caption))) return

    throw new Error('media tidak ditemukan')
  } catch (err) {
    console.error('Pinterest error:', err)
    await sock.sendMessage(from, { text: '❌ Gagal download dari Pinterest. Pastikan link pin-nya publik.' }, { quoted: m })
  } finally {
    cleanup(fs.readdirSync(TMP).filter((f) => f.startsWith(prefix)).map((f) => path.join(TMP, f)))
  }
}

// ---------- bot ----------
let reconnectTries = 0

async function start() {
  patchDecodeForAudioSticker()
  const { state, saveCreds } = await useMultiFileAuthState('auth')

  // pakai versi WhatsApp Web terbaru; kalau gagal diambil, pakai bawaan Baileys
  let version
  try {
    if (typeof fetchLatestBaileysVersion === 'function') version = (await fetchLatestBaileysVersion()).version
  } catch (err) {
    console.log('⚠️ Gagal ambil versi WhatsApp terbaru, pakai bawaan:', err.message)
  }

  const sock = makeWASocket({
    auth: state,
    ...(version ? { version } : {}),
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
  })
  let closed = false

  sock.ev.on('creds.update', saveCreds)

  if (!sock.authState.creds.registered) {
    setTimeout(async () => {
      if (closed) return
      try {
        const code = await sock.requestPairingCode(PHONE)
        console.log('\nKODE PAIRING:', code, '\n')
      } catch (err) {
        console.log('⚠️ Gagal minta kode pairing:', err.message)
      }
    }, 3000)
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      reconnectTries = 0
      console.log('✅ Bot tersambung')
    }
    if (connection === 'close') {
      closed = true
      const err = lastDisconnect?.error
      const code = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.statusCode
      const detail = err?.output?.payload?.message || err?.message || 'tanpa keterangan'
      console.log(`🔌 Terputus (kode ${code ?? '?'}): ${detail}`)

      // 401 = loggedOut. Jangan hapus auth otomatis; kredensial perlu diamankan
      // sebelum pengguna memutuskan untuk menautkan ulang perangkat.
      if (code === DisconnectReason.loggedOut || code === 401) {
        console.log('❌ WhatsApp menolak sesi (401 / loggedOut). Bot berhenti agar tidak reconnect terus.')
        console.log('ℹ️ Folder auth tidak dihapus. Backup dulu, lalu tautkan ulang perangkat jika diperlukan.')
        return
      }
      if (code === DisconnectReason.connectionReplaced) {
        console.log('⚠️ Sesi ini sedang dipakai proses lain (mis. bot yang sama masih jalan di sesi Termux lain). ' +
          'Matikan semuanya dengan "pkill node", lalu jalankan sekali saja.')
        return
      }
      if (code === 405) {
        console.log('⚠️ WhatsApp menolak koneksi (405). Ini tidak otomatis berarti sesi logout.')
        console.log('ℹ️ Periksa versi Baileys dengan: npm list @whiskeysockets/baileys')
        return
      }
      if (code === DisconnectReason.badSession) {
        console.log('⚠️ Sesi rusak (500). Hapus folder auth lalu jalankan ulang, lalu pairing lagi.')
        return
      }

      // jeda bertahap (2, 4, 8 ... maks 30 detik) supaya tidak berputar cepat tanpa henti
      const wait = code === DisconnectReason.restartRequired ? 500 : Math.min(30000, 2000 * 2 ** reconnectTries++)
      console.log(`🔄 Reconnect dalam ${Math.round(wait / 1000)} detik...`)
      setTimeout(() => start().catch((e) => console.error('start gagal:', e)), wait)
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    const m = messages[0]
    if (!m?.message || m.key.fromMe) return

    const from = m.key.remoteJid
    const msg = m.message

    // Deteksi audio/VN yang dikirim langsung ke bot dan simpan otomatis per pengirim.
    // Pesan dengan caption .sa dilewatkBUG_STIKER aktif ----
    const bare = Object.keys(msg).every((k) => k === 'messageContextInfo' || k === 'senderKeyDistributionMessage')
    const unknownSound = bare && msg.pbRaw && msg.pbRaw.includes('image/webp') && msg.pbRaw.includes('audio/')
    if (msg.stickerMessage || msg.stickerAudioRaw || msg.stickerDump || unknownSound) {
      try {
        const raw = audioFromMessage(msg)
        if (raw) cacheStickerAudio(m.key.id, raw)
        const tree = msg.pbRaw ? describeTree(msg.pbRaw, 0, msg.pbRaw.length) : (msg.stickerDump || '(tidak terbaca)')
        console.log('\n[STIKER MASUK] audio:', raw ? raw.length + ' byte' : 'tidak ada', '\nstruktur:', tree)
        if (DEBUG_STIKER && !from.endsWith('@g.us')) {
          await sock.sendMessage(from, {
            text:
              `📋 Stiker masuk\n` +
              `Audio: ${raw ? '✅ ada (' + raw.length + ' byte), tersimpan untuk .a' : '❌ tidak terdeteksi'}\n` +
              `Struktur: ${tree.slice(0, 700)}`,
          }, { quoted: m })
        }
      } catch (err) {
        console.error('[STIKER MASUK] gagal:', err)
      }
      return
    }

    const text = (
      msg.conversation ||
      msg.extendedTextMessage?.text ||
      msg.imageMessage?.caption ||
      msg.videoMessage?.caption ||
      msg.documentMessage?.caption ||
      ''
    ).trim()

    if (!PREFIXES.includes(text[0])) return
    const cmd = text.slice(1).split(/\s+/)[0].toLowerCase()

    if (cmd === 's' || cmd === 'stiker' || cmd === 'sticker') {
      await handleSticker(sock, m, from, msg)
    } else if (cmd === 'sa') {
      await handleSa(sock, m, from, msg, text)
    } else if (cmd === 'la') {
      await handleAudioList(sock, m, from, text)
    } else if (cmd === 'lah') {
      await handleAudioDelete(sock, m, from, text)
    } else if (cmd === 'rn' || cmd === 'rename') {
      await handleAudioRename(sock, m, from, text)
    } else if (cmd === 'a') {
      await handleStickerAudio(sock, m, from, msg)
    } else if (cmd === 'sj') {
      await handleStickerJpeg(sock, m, from, msg)
    } else if (cmd === 'toaudio') {
      await handleToAudio(sock, m, from, msg)
    } else if (cmd === 'tt') {
      await handleTikTok(sock, m, from, text, false)
    } else if (cmd === 'ttaudio') {
      await handleTikTok(sock, m, from, text, true)
    } else if (cmd === 'x' || cmd === 'twitter') {
      await handleX(sock, m, from, text)
    } else if (cmd === 'pin' || cmd === 'pinterest') {
      await handlePinterest(sock, m, from, text)
    } else if (cmd === 'menu') {
      await sock.sendMessage(from, { text: MENU_TEXT }, { quoted: m })
    }
  })
}

start()
