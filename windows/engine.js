import {Detector,containsNsfw} from './detector.js'
const $=id=>document.getElementById(id)
const send=msg=>chrome.webview.postMessage(msg)
const d=new Detector()
const inputs=[...document.querySelectorAll('input')]
const saved=JSON.parse(localStorage.getItem('desktop-v2')||'{}')
const prop=el=>el.type==='range'?'value':'checked'
const on=id=>$(id).checked
let active=false, ready=false
const previous=new Map()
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
  previous.clear()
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
    update()
    localStorage.setItem('desktop-v2',JSON.stringify(Object.fromEntries(inputs.map(i=>[i.id,i[prop(i)]]))))
  }
}
$('toggle').onclick=toggle
const canvas=document.createElement('canvas')
canvas.width=160
canvas.height=90
const ctx=canvas.getContext('2d',{willReadFrequently:true})
function mediaFilter(img,index){
  if(on('images')&&on('videos'))return ()=>true
  ctx.drawImage(img,0,0,160,90)
  const pixels=ctx.getImageData(0,0,160,90).data
  const prev=previous.get(index)
  previous.set(index,pixels)
  return ([x,y,w,h])=>{
    if(!prev)return true
    let changed=0,count=0
    for(let j=Math.max(0,Math.floor(y*90));j<Math.min(90,(y+h)*90);j++){
      for(let i=Math.max(0,Math.floor(x*160));i<Math.min(160,(x+w)*160);i++){
        const p=4*(j*160+i)
        if(Math.abs(prev[p+1]-pixels[p+1])>14)changed++
        count++
      }
    }
    return on(changed>count*.055?'videos':'images')
  }
}
chrome.webview.addEventListener('message',async ({data:m})=>{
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
    const img=new Image()
    img.src='data:image/jpeg;base64,'+m.image
    await img.decode()
    const accept=mediaFilter(img,m.index)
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
      const r=await d.human.detect(img,{face:{description:{enabled:!all||m.test},detector:{minConfidence:m.test ? .25 : .65-.45*strict,skipFrames:0,skipTime:0}}})
      if(!r.face)throw Error(r.error||'face model')
      for(const f of r.face){
        if(!m.test&&!all&&!(f.gender==='male'?on('male'):f.gender==='female'&&on('female')))continue
        const [x,y,w,h]=f.box
        const box=[(x-w*.22)/img.width,(y-h*.35)/img.height,w*1.44/img.width,h*1.6/img.height]
        if(!m.test&&!accept(box))continue
        if(!m.test&&on('whole')){boxes.push(full);break}
        boxes.push(box)
      }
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

