import { spawn } from 'node:child_process';
import { access, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { seedLocalFixtures } from './local/fixtures.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const runtime=path.join(root,'.test-artifacts','local-stack');
const localFolder=path.join(runtime,'supabase');

function run(command,args,{capture=false,env=process.env}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd:root,env,stdio:capture?['ignore','pipe','pipe']:'inherit'});
    let output='',errors='';
    if(capture){child.stdout.on('data',data=>output+=data);child.stderr.on('data',data=>errors+=data);}
    child.on('error',reject);
    child.on('exit',code=>code===0?resolve(output):reject(new Error(capture?errors.trim()||'Comando local falhou.':`Comando local terminou com código ${code}.`)));
  });
}
async function cli(args,options) {
  // Never use the repository's linked supabase/.temp directory.
  const env={...process.env,SUPABASE_ACCESS_TOKEN:'',SUPABASE_DB_PASSWORD:''};
  if(process.platform==='win32'){
    const dockerBin=path.join(process.env.ProgramFiles??'C:\\Program Files','Docker','Docker','resources','bin');
    await access(path.join(dockerBin,'docker.exe'));
    // Codex may have started before Docker was installed, so refresh PATH here.
    env.PATH=dockerBin+path.delimiter+(env.PATH??env.Path??'');
    delete env.Path;
    env.DOCKER_HOST='npipe:////./pipe/dockerDesktopLinuxEngine';
    env.DOCKER_CONTEXT='desktop-linux';
    env.DOCKER_TLS_VERIFY='';env.DOCKER_CERT_PATH='';
  }
  const runOptions={...options,env};
  const localCli=path.join(root,'node_modules','supabase','dist','supabase.js');
  const globalCli=process.env.APPDATA&&path.join(process.env.APPDATA,'npm','node_modules','supabase','dist','supabase.js');
  for(const candidate of [localCli,globalCli].filter(Boolean)){
    try{await access(candidate);}catch{continue;}
    return run(process.execPath,[candidate,...args,'--workdir',runtime],runOptions);
  }
  if(process.platform==='win32')throw new Error('Supabase CLI não encontrado. Instale o CLI antes de iniciar.');
  return run('supabase',[...args,'--workdir',runtime],runOptions);
}
export function localConnection(status) {
  const url=status.API_URL??status.api?.url;
  const anon=status.ANON_KEY??status.auth?.anon_key;
  const service=status.SERVICE_ROLE_KEY??status.auth?.service_role_key;
  const parsed=new URL(url);
  if(parsed.protocol!=='http:'||!['127.0.0.1','localhost'].includes(parsed.hostname)||parsed.port!=='54321'||parsed.username||parsed.password||!['','/'].includes(parsed.pathname)||parsed.search||parsed.hash)throw new Error('O ambiente funcional aceita somente o Supabase local na porta 54321.');
  if(!anon||!service)throw new Error('As chaves do Supabase local não foram encontradas no status do CLI.');
  return {url:parsed.origin,anon,service};
}
async function connection(){return localConnection(JSON.parse(await cli(['status','-o','json'],{capture:true})));}
async function prepare(){
  await mkdir(path.join(localFolder,'migrations'),{recursive:true});
  await copyFile(path.join(root,'scripts','local','config.toml'),path.join(localFolder,'config.toml'));
  const files=(await readdir(path.join(root,'supabase','migrations'))).filter(file=>file.endsWith('.sql')).sort();
  for(const file of files)await copyFile(path.join(root,'supabase','migrations',file),path.join(localFolder,'migrations',file));
  console.log(`${files.length} migrations copiadas para a instância local isolada.`);
}
async function credentials(){
  const file=path.join(runtime,'credentials.json');
  try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  const users=[['admin','Administrador Local'],['barbeiro1','Barbeiro de Teste 1'],['barbeiro2','Barbeiro de Teste 2']].map(([name,fullName])=>({email:`${name}@barberon.local.test`,password:randomBytes(24).toString('base64url'),fullName}));
  await writeFile(file,JSON.stringify(users,null,2),{mode:0o600,flag:'wx'});
  return users;
}
async function seed(){
  const {url,service}=await connection();
  const client=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await client.auth.admin.listUsers({page:1,perPage:1000});
  if(error)throw error;
  const users=[];
  for(const login of await credentials()){
    let user=data.users.find(user=>user.email===login.email);
    if(!user){
      const result=await client.auth.admin.createUser({email:login.email,password:login.password,email_confirm:true,user_metadata:{full_name:login.fullName}});
      if(result.error)throw result.error;
      user=result.data.user;
    }
    users.push(user);
  }
  await seedLocalFixtures(client,users);
  console.log('Usuários e registros locais preparados. Acesso: .test-artifacts/local-stack/credentials.json');
}
async function dev(build=false,serve=false){
  const {url,anon,service}=await connection();
  const env={...process.env};
  // Set empty overrides before Next loads .env.local; no remote keys are inherited.
  for(const file of ['.env','.env.local','.env.development','.env.development.local','.env.production','.env.production.local']){
    let source;try{source=await readFile(path.join(root,file),'utf8');}catch(error){if(error.code==='ENOENT')continue;throw error;}
    for(const line of source.split(/\r?\n/)){const match=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);if(match)env[match[1]]='';}
  }
  for(const key of Object.keys(env))if(/(?:KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL|SUPABASE|^MP_)/i.test(key))env[key]='';
  Object.assign(env,{NODE_ENV:build||serve?'production':'development',BARBER_LOCAL_PREVIEW:'',BARBER_LOCAL_TEST_MODE:'1',NEXT_PUBLIC_BARBER_SLUG:'barber-on-local',NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service,INTEGRATION_ENCRYPTION_KEY:await encryptionKey()});
  if (serve) env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --import=${pathToFileURL(path.join(root,'scripts/local/outbound-guard.mjs')).href}`;
  if(build){await run(process.execPath,['node_modules/next/dist/bin/next','build'],{env});return;}
  console.log('Dashboard real: http://127.0.0.1:3000/dashboard — banco local; integrações externas bloqueadas.');
  await run(process.execPath,['node_modules/next/dist/bin/next',serve?'start':'dev','--hostname','127.0.0.1','--port','3000'],{env});
}
async function encryptionKey(){
  const file=path.join(runtime,'integration-key');
  try{return (await readFile(file,'utf8')).trim();}catch(error){if(error.code!=='ENOENT')throw error;}
  const key=randomBytes(32).toString('hex');await writeFile(file,key,{mode:0o600,flag:'wx'});return key;
}
async function main(){
  const command=process.argv[2];
  if(command==='prepare')return prepare();
  if(command==='start'){await prepare();await cli(['start'],{capture:true});console.log('Supabase local iniciado.');await seed();return;}
  if(command==='seed')return seed();
  if(command==='migrate'){await connection();await prepare();return cli(['migration','up']);}
  if(command==='dev')return dev();
  if(command==='build')return dev(true);
  if(command==='serve')return dev(false,true);
  if(command==='status'){const {url}=await connection();console.log(`API local: ${url}\nStudio: http://127.0.0.1:54323`);return;}
  if(command==='stop')return cli(['stop']);
  throw new Error('Use: node scripts/local-stack.mjs prepare|start|seed|migrate|dev|build|serve|status|stop');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
