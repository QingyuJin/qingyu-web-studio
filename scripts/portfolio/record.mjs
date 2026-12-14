import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import ffmpeg from '@ffmpeg-installer/ffmpeg'

// Capture real browser frames. Retime each chapter to the accompanying subtitle.
export async function record(page) {
  const dir=mkdtempSync(resolve('node_modules/.portfolio/take-'))
  const cdp=await page.context().newCDPSession(page)
  let n=0
  const frames=[], chapters=[]
  const save=bytes=>{
    const name='frame'+(++n)+'.jpg'
    writeFileSync(resolve(dir,name),bytes)
    frames.push({name,t:performance.now()})
  }
  cdp.on('Page.screencastFrame',({data,sessionId})=>{
    void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{})
    if(chapters.length) save(Buffer.from(data,'base64'))
  })
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:89,maxWidth:1360,maxHeight:850})
  const snapshot=async()=>save(await page.screenshot({type:'jpeg',quality:93}))
  return {
    async mark(seconds,text){
      if(chapters.length) await snapshot()
      chapters.push({seconds,text,start:frames.length})
      await snapshot()
      await page.waitForTimeout(450)
    },
    async finish(){
      await snapshot()
      await cdp.send('Page.stopScreencast')
      const playlist=[],subs=[]
      let cursor=0
      const stamp=n=>new Date(n*1000).toISOString().slice(11,19)+',000'
      chapters.forEach(({start,seconds,text},i)=>{
        const group=frames.slice(start,chapters[i+1]?.start)
        const first=group[0].t,last=group.at(-1).t
        for(const [j,f] of group.entries()){
          const duration=j===group.length-1 ? 1.4 : (group[j+1].t-f.t)*(seconds-1.4)/Math.max(1,last-first)
          playlist.push("file '"+f.name+"'","duration "+duration.toFixed(6))
        }
        subs.push(String(i+1),stamp(cursor)+' --> '+stamp(cursor+seconds),text,'')
        cursor+=seconds
      })
      playlist.push("file '"+frames.at(-1).name+"'")
      if(cursor!==60) throw Error('Expected 60s')
      writeFileSync(resolve(dir,'clip.txt'),playlist.join('\n')+'\n')
      writeFileSync('docs/quoteflow.en.srt',subs.join('\n'))
      const r=spawnSync(ffmpeg.path,['-loglevel','error','-y','-f','concat','-i','clip.txt','-vf','fps=25','-c:v','libx264','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart','-t','60',resolve('docs/quoteflow.mp4')],{cwd:dir,windowsHide:true,stdio:'inherit'})
      if(r.status!==0) throw Error('Video encoding failed')
      copyFileSync('docs/quoteflow.mp4','apps/legacy/public/studio/work/quoteflow.mp4')
      writeFileSync('apps/legacy/public/studio/work/quoteflow.en.vtt','WEBVTT\n\n'+subs.join('\n').replaceAll(',000','.000'))
    }
  }
}
