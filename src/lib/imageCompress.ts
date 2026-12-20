// Mengecilkan foto dari kamera HP (biasanya 5-10 MB) sebelum diunggah.
// Hasil JPEG, sisi terpanjang maksimal 1600 px. Jika gagal, file asli dikembalikan.
export async function compressImage(file:File,maxSide=1600,quality=.82):Promise<File>{
  if(!file.type.startsWith('image/'))return file
  // Foto kecil tidak perlu diproses ulang.
  if(file.size<=800*1024)return file
  try{
    let width=0,height=0
    let draw:(ctx:CanvasRenderingContext2D,w:number,h:number)=>void
    if(typeof createImageBitmap==='function'){
      const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'})
      width=bitmap.width;height=bitmap.height
      draw=(ctx,w,h)=>{ctx.drawImage(bitmap,0,0,w,h);bitmap.close()}
    }else{
      const url=URL.createObjectURL(file)
      const img=await new Promise<HTMLImageElement>((resolve,reject)=>{
        const el=new Image()
        el.onload=()=>resolve(el)
        el.onerror=()=>reject(new Error('Foto tidak dapat dibaca.'))
        el.src=url
      })
      URL.revokeObjectURL(url)
      width=img.naturalWidth;height=img.naturalHeight
      draw=(ctx,w,h)=>ctx.drawImage(img,0,0,w,h)
    }
    const scale=Math.min(1,maxSide/Math.max(width,height))
    const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
    const canvas=document.createElement('canvas')
    canvas.width=w;canvas.height=h
    const ctx=canvas.getContext('2d')
    if(!ctx)return file
    ctx.fillStyle='#ffffff'
    ctx.fillRect(0,0,w,h)
    draw(ctx,w,h)
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality))
    if(!blob||blob.size>=file.size)return file
    const name=file.name.replace(/\.[^.]+$/,'')||'foto'
    return new File([blob],`${name}.jpg`,{type:'image/jpeg',lastModified:Date.now()})
  }catch{
    return file
  }
}
