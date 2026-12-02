import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';

// Export the existing logo SVG into the formats browsers and installed apps use.
for(const [file,size] of [['icon-192.png',192],['icon-512.png',512],['apple-touch-icon.png',180]]){
  await sharp('public/icon.svg').resize(size,size).png().toFile(`public/${file}`);
}
await sharp('public/icon.svg').resize(410,410).extend({top:51,bottom:51,left:51,right:51,background:'#000000'}).png().toFile('public/icon-maskable-512.png');

const sizes=[16,32,48,64,128,256];
const frames=await Promise.all(sizes.map(size=>sharp('public/icon.svg').resize(size,size).png().toBuffer()));
const header=Buffer.alloc(6+16*frames.length);
header.writeUInt16LE(1,2);
header.writeUInt16LE(frames.length,4);
let offset=header.length;
for(let index=0;index<frames.length;index++){
  const entry=6+16*index,size=sizes[index],frame=frames[index];
  header[entry]=size===256?0:size;header[entry+1]=header[entry];
  header.writeUInt16LE(1,entry+4);header.writeUInt16LE(32,entry+6);
  header.writeUInt32LE(frame.length,entry+8);header.writeUInt32LE(offset,entry+12);
  offset+=frame.length;
}
await writeFile('public/favicon.ico',Buffer.concat([header,...frames]));
console.log('Ícones exportados da logo existente: SVG, ICO, PNG e PWA.');
