import {Detector,containsNsfw} from './detector.js'
const $=id=>document.getElementById(id)
const send=msg=>chrome.webview.postMessage(msg)
const d=new Detector()
const inputs=[...document.querySelectorAll('input:not(#startup)')]
const saved=JSON.parse(localStorage.getItem('desktop-v2')||'{}')
const prop=el=>el.type==='range'?'value':'checked'
const on=id=>$(id).checked
let active=false, ready=false
const screens = new Map()
let generation = 0
function resetTracking(){
  screens.clear()
  generation++
}
const messages={
  start:['بدء التمويه','Start blurring'],stop:['إيقاف التمويه','Stop blurring'],
  loading:['جارٍ تحميل النماذج…','Loading models…'],ready:['جاهز','Ready'],
  running:['التمويه يعمل','Blurring active'],stopped:['متوقف','Stopped'],
  invalid:['اختر نوع الوسائط وما تريد تمويهه','Select media and what to blur'],
  capture:['تعذّر التقاط الشاشة','Screen capture failed'],
  error:['تعذّر التحليل','Analysis failed']
}
let statusKey='loading'
const language=$('language')
const labels=[...document.querySelectorAll('[data-en]')].map(el=>[el,el.textContent])
function showStatus(key){
  statusKey=key
  const i=language.value==='en'?1:0
  $('status').textContent=messages[key][i]
  $('toggle').textContent=messages[active?'stop':'start'][i]
}
function applyLanguage(lang){
  language.value=lang
  document.documentElement.lang=lang
  document.documentElement.dir=lang==='en'?'ltr':'rtl'
  for(const [el,ar] of labels)el.textContent=lang==='en'?el.dataset.en:ar
  showStatus(statusKey)
  send('lang:'+lang)
}
language.onchange=()=>{
  applyLanguage(language.value)
  localStorage.setItem('desktop-language',language.value)
}
applyLanguage(localStorage.getItem('desktop-language')==='en'?'en':'ar')
function toggle(){
  if(!ready)return
  active=!active
  resetTracking()
  showStatus(active?'running':'stopped')
  send(active?(on('guard')?'guard':'start'):'stop')
}
function fail(e){
  if(active)toggle()
  showStatus('error')
  send('error '+String(e))
}
function update(){
  $('percent').value=$('strict').value+'%'
  $('amount').value=$('strength').value+'%'
  $('strength').disabled=$('gray').disabled=on('solid')
  const valid=(on('female')||on('male')||on('unsafe'))&&(on('images')||on('videos'))
  if(!valid&&active)toggle()
  $('toggle').disabled=!ready||!valid
  if(ready&&!active)showStatus(valid?'ready':'invalid')
}
for(const el of inputs){
  if(el.id in saved)el[prop(el)]=saved[el.id]
  el.oninput=()=>{
    resetTracking()
    update()
    localStorage.setItem('desktop-v2',JSON.stringify(Object.fromEntries(inputs.map(i=>[i.id,i[prop(i)]]))))
  }
}
$('startup').onchange=()=>{
  $('startup').disabled=true
  send($('startup').checked?'startup:on':'startup:off')
}
$('toggle').onclick=toggle
const canvas=document.createElement('canvas')
const width = 160
const height = 90
canvas.width = width
canvas.height = height
const ctx = canvas.getContext('2d', {willReadFrequently:true})

function beginFrame(img, index){
  ctx.drawImage(img, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  const last = screens.get(index)
  const prev = last?.width === img.width && last.height === img.height ? last : null
  const now = performance.now()
  const motion = new Float64Array(width * height)
  const changed = new Uint8Array(width * height)
  if(prev){
    for(let i = 0; i < motion.length; i++){
      const p = i * 4
      const difference = Math.abs(prev.pixels[p] - pixels[p]) +
        Math.abs(prev.pixels[p+1] - pixels[p+1]) +
        Math.abs(prev.pixels[p+2] - pixels[p+2])
      changed[i] = difference > 42 ? 1 : 0
      motion[i] = changed[i] ? now + 650 : prev.motion[i]
    }
  }
  const state = {
    width:img.width, height:img.height, pixels, motion, tracks:[],
    tiles:prev?.tiles ?? new Map(),
    step:prev?.step ?? 0
  }
  screens.set(index, state)
  function fraction([x,y,w,h], values, threshold){
    let count = 0, total = 0
    for(let j = Math.max(0, Math.floor(y*height)); j < Math.min(height,(y+h)*height); j++){
      for(let i = Math.max(0, Math.floor(x*width)); i < Math.min(width,(x+w)*width); i++){
        if(values[j*width+i] > threshold) count++
        total++
      }
    }
    return total ? count / total : 0
  }
  function accept(box){
    if(!prev || (on('images') && on('videos'))) return true
    return on(fraction(box, motion, now) > .055 ? 'videos' : 'images')
  }
  function stabilize(boxes){
    const tracks = prev?.tracks ?? []
    const pairs = []
    for(const track of tracks){
      for(const box of boxes){
        const overlap = intersectionOverUnion(track.box, box)
        if(overlap > .25) pairs.push({track, box, overlap})
      }
    }
    // Assign strongest overlaps first, even if the detector changes face order.
    pairs.sort((a,b) => b.overlap - a.overlap)
    const matched = new Map()
    const used = new Set()
    for(const {track, box} of pairs){
      if(used.has(track) || matched.has(box)) continue
      matched.set(box, track)
      used.add(track)
    }
    for(const box of boxes){
      const track = matched.get(box)
      const stable = track ? smoothBox(track.box, box, fraction(track.box, changed, 0)) : box
      state.tracks.push({box:stable, seen:now})
    }
    for(const track of tracks){
      if(used.has(track) || now - track.seen > 450) continue
      if(fraction(track.box, changed, 0) < .55 && accept(track.box)) state.tracks.push(track)
    }
    return state.tracks.map(track => track.box)
  }
  return {accept, stabilize, tileState:{state, change:region => fraction(region, changed, 0)}}
}

function smoothBox(previous, measured, change){
  // Re-scanning a static face at another scale should not move its mask.
  if(change < .015) return previous
  const [x,y,w,h] = previous
  const [left,top,width,height] = measured
  function followCenter(center, target, size){
    const delta = target - center
    if(Math.abs(delta) <= size * .035) return center
    return Math.abs(delta) > size * .09 ? target : center + delta * .55
  }
  function followSize(size, target){
    const delta = target - size
    if(Math.abs(delta) <= size * .08) return size
    // Tight masks need to follow a face moving closer without exposing its edges.
    if(delta > 0) return Math.max(size + delta * .55, target * .94)
    return Math.min(size + delta * .22, target * 1.20)
  }
  const cx = followCenter(x + w/2, left + width/2, w)
  const cy = followCenter(y + h/2, top + height/2, h)
  const newWidth = followSize(w, width)
  const newHeight = followSize(h, height)
  return [cx - newWidth/2, cy - newHeight/2, newWidth, newHeight]
}

function intersectionOverUnion([x,y,w,h], [a,b,c,d]){
  const dx = Math.max(0, Math.min(x+w,a+c) - Math.max(x,a))
  const dy = Math.max(0, Math.min(y+h,b+d) - Math.max(y,b))
  const intersection = dx * dy
  return intersection / (w*h + c*d - intersection)
}
// Scan overlapping square regions to keep small faces large in the 256x256 detector.
const detailCanvas = document.createElement('canvas')
const detailContext = detailCanvas.getContext('2d')
function detailRegions(img){
  const side = Math.min(img.width, img.height, Math.max(1, Math.round(Math.max(img.width,img.height) * .35)))
  function offsets(length){
    const span = length - side
    if(span === 0) return [0]
    const steps = Math.ceil(span / (side * .8))
    return Array.from({length:steps+1}, (_, i) => Math.round(i * span / steps))
  }
  return offsets(img.height).flatMap(y => offsets(img.width).map(x => [x,y,side]))
}

async function detectRegion(input, describe, confidence, x=0, y=0, mirror=false){
  const result = await d.human.detect(input, {face:{
    description:{enabled:describe},
    detector:{minConfidence:confidence, skipFrames:0, skipTime:0}
  }})
  if(!result.face) throw Error(result.error || 'face model')
  return result.face.map(face => {
    const [left, top, w, h] = face.box
    const localX = mirror ? input.width - left - w : left
    const landmarks = face.mesh?.slice(0,4).map(([px,py]) =>
      [x + (mirror ? input.width - px : px), y + py])
    return {box:[x+localX, y+top, w, h], landmarks, gender:face.gender, score:face.boxScore}
  })
}

function faceMask(face, img){
  const [x,y,w,h] = face.box
  let turn = 0
  if(face.landmarks?.length === 4){
    const [eyeA,eyeB,nose] = face.landmarks
    // A profile has closely projected eyes and a nose to one side of them.
    const eyeGap = Math.abs(eyeA[0] - eyeB[0]) / w
    const profile = Math.max(0, Math.min(1, (.25 - eyeGap) / .12))
    const noseOffset = (nose[0] - (eyeA[0]+eyeB[0])/2) / w
    turn = profile * Math.max(-1, Math.min(1, noseOffset / .18))
  }
  // The profile detector centres its box toward the nose. Shift toward the ear.
  const side = Math.abs(turn)
  const cx = x + w * (.5 - .17 * turn)
  const maskWidth = w * (1.02 + .08 * side)
  let top = y - h * (.17 + .20 * side)
  let bottom = y + h * (1.05 - .06 * side)
  if(side > 0){
    // Limit excess forehead and neck padding when the detector overshoots.
    const mouthY = face.landmarks[3][1]
    const chin = Math.max(y + .93*h, Math.min(y + 1.06*h, mouthY + .34*h))
    bottom += side * (chin - bottom)
    top += side * Math.max(0, mouthY - .96*h - top)
  }
  return [(cx-maskWidth/2)/img.width, top/img.height,
          maskWidth/img.width, (bottom-top)/img.height]
}

// Match the square detail crops without stretching faces on wide or tall screens.
const overview = document.createElement('canvas')
const overviewContext = overview.getContext('2d')
async function detectOverview(img, describe, strict){
  const side = Math.max(img.width,img.height)
  if(overview.width !== side || overview.height !== side){
    overview.width = overview.height = side
    overviewContext.fillStyle = '#444'
  }
  const x = Math.floor((side-img.width)/2)
  const y = Math.floor((side-img.height)/2)
  overviewContext.fillRect(0,0,side,side)
  overviewContext.drawImage(img,x,y)
  const faces = await detectRegion(overview, describe, .65 - .45*strict, -x, -y)
  return faces.filter(({box:[left,top,w,h]}) => {
    const cx = left + w/2
    const cy = top + h/2
    return cx >= 0 && cx < img.width && cy >= 0 && cy < img.height
  })
}

async function detectFaces(img, describe, strict, tileState){
  const main = await detectOverview(img,describe,strict)
  const regions = detailRegions(img)
  const details = []
  const {state} = tileState
  const current = state.step++ % regions.length
  const now = performance.now()
  for(const [i, [x,y,side]] of regions.entries()){
    const region = [x/img.width,y/img.height,side/img.width,side/img.height]
    let tile = state.tiles.get(i)
    if(tile && (now - tile.time > 1800 || tileState.change(region) > .40)){
      state.tiles.delete(i)
      tile = null
    }
    if(i === current){
      // Alternate orientation on later passes for asymmetric profile views.
      const mirror = Math.floor((state.step-1) / regions.length) % 2 === 1
      detailCanvas.width = detailCanvas.height = side
      if(mirror) detailContext.setTransform(-1,0,0,1,side,0)
      detailContext.drawImage(img, x,y,side,side,0,0,side,side)
      const faces = await detectRegion(detailCanvas, describe, .72 - .24*strict, x,y,mirror)
      tile = {faces, time:now}
      state.tiles.set(i, tile)
    }
    if(!tile) continue
    for(const face of tile.faces){
      const [left,top,w,h] = face.box
      // Ignore partial detections cut by an internal crop boundary.
      if((x>0 && left<=x+1) || (y>0 && top<=y+1) ||
         (x+side<img.width && left+w>=x+side-1) ||
         (y+side<img.height && top+h>=y+side-1)) continue
      const bounds = [left/img.width,top/img.height,w/img.width,h/img.height]
      if(i !== current && tileState.change(bounds) > .28){
        face.stale = true
      }
      if(!face.stale) details.push(face)
    }
  }
  const combined = []
  // Keep a consistent full-frame measurement for well-resolved faces.
  // Tile confidence can still improve classification or supply missed faces.
  const reliable = main.filter(face => face.score >= .55 && face.box[2] >= Math.max(img.width, img.height) * .06)
  const remaining = [...details, ...main.filter(face => !reliable.includes(face))]
  reliable.sort((a,b) => b.score - a.score)
  remaining.sort((a,b) => b.score - a.score)
  for(const face of [...reliable, ...remaining]){
    const match = combined.find(other => {
      const [x,y,w,h] = face.box
      const [a,b,c,d] = other.box
      const close = Math.abs(x+w/2-a-c/2) < .32*Math.max(w,c) &&
                    Math.abs(y+h/2-b-d/2) < .32*Math.max(h,d)
      return close || intersectionOverUnion(face.box,other.box) > .30
    })
    if(!match) combined.push({...face})
    else if(match.gender === 'unknown' || (face.gender !== 'unknown' && face.score > match.score)){
      match.gender = face.gender
      match.score = face.score
    }
  }
  return combined
}

chrome.webview.addEventListener('message',async ({data:m})=>{
  if(m==='startup:on'||m==='startup:off'){
    $('startup').checked=m==='startup:on'
    $('startup').disabled=false
    return
  }
  if(m==='autostart'){
    if(!active && !$('toggle').disabled)toggle()
    else if(!active)send('show-settings')
    return
  }
  if(m==='toggle'){if(!$('toggle').disabled)toggle();return}
  if(m==='nokey'){$('key').hidden=true;return}
  if(m==='failed'){if(active)toggle();showStatus('capture');return}
  try{
    if(m.test){
      const original=language.value
      for(const lang of ['en','ar']){
        applyLanguage(lang)
        const root=document.documentElement
        if(root.scrollHeight>innerHeight||root.scrollWidth>innerWidth)throw Error('UI overflow '+lang)
        if(document.querySelector('h1').textContent!==(lang==='en'?'Screen Blur':'تمويه الشاشة'))throw Error('Translation failed')
      }
      applyLanguage(original)
    }
    const frameGeneration = generation
    const img=new Image()
    img.src='data:image/jpeg;base64,'+m.image
    await img.decode()
    const {accept, stabilize, tileState} = beginFrame(img, m.index)
    const strict=+$('strict').value/100
    const all=on('male')&&on('female')
    const boxes=[],full=[0,0,1,1]
    if((on('unsafe')&&accept(full))||m.test){
      const tensor=d.human.tf.browser.fromPixels(img)
      try{
        const scores=await d.nsfwModelClassify(tensor)
        if(!scores?.length)throw Error('classification failed')
        if(containsNsfw(scores,strict)&&!m.test)boxes.push(full)
      }finally{tensor.dispose()}
    }
    if(!boxes.length&&(on('female')||on('male')||m.test)){
      const detections = await detectFaces(img, !all || m.test, strict, tileState)
      const faces = []
      for(const f of detections){
        if(!m.test&&!all&&!(f.gender==='male'?on('male'):f.gender==='female'&&on('female')))continue
        const box = faceMask(f, img)
        if(!m.test&&!accept(box))continue
        faces.push(box)
      }
      const visible = stabilize(faces)
      if(!m.test && on('whole') && visible.length) boxes.push(full)
      else boxes.push(...visible)
    }
    if(frameGeneration !== generation){
      screens.delete(m.index)
      boxes.length = 0
    }
    send(JSON.stringify({id:m.id,boxes,strength:Math.round(2+.26*$('strength').value),gray:on('gray'),solid:on('solid')}))
  }catch(e){fail(e)}
})
try{
  await d.initHuman()
  ready=true
  update()
  send('ready')
}catch(e){fail(e)}

