// @vitest-environment node
import {it,expect} from 'vitest';
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
it('keeps credential literals out of distributed source files',async()=>{
 const roots=['src','scripts','docs','supabase/migrations','supabase/functions','apps/mobile/src','tests'];
 const patterns=[/eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}/,/APP_USR-\d{10,}-[A-Za-z0-9-]{15,}/,/\b(?:sb_secret_|sk_live_|sk-ant-)[A-Za-z0-9_-]{20,}/,/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/];
 const flagged:string[]=[];
 async function scan(dir:string):Promise<void>{
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const file=path.join(dir,entry.name);
   if(entry.isDirectory())await scan(file);
   else if(/\.(?:ts|tsx|js|mjs|json|sql|md|ps1)$/.test(file)){
    const source=await readFile(file,'utf8');
    if(patterns.some(pattern=>pattern.test(source)))flagged.push(file);
   }
  }
 }
 for(const root of roots)await scan(root);
 for(const entry of await readdir('.',{withFileTypes:true})){
  if(entry.isFile()&&/\.(?:js|mjs|ts|sql|md|json|ps1)$/.test(entry.name)){
   const source=await readFile(entry.name,'utf8');
   if(patterns.some(pattern=>pattern.test(source)))flagged.push(entry.name);
  }
 }
 expect(flagged).toEqual([]);
});
