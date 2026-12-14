// 升级恢复演练回归脚本：旧版 pg_dump 备份 → 全新 Postgres 恢复 → 当前服务端镜像启动（迁移自动补齐）→ API 读写与幂等验证 → 清理。
// 对应 ROADMAP v1.0.0「已验证至少一条从较早版本升级并恢复运行的路径」；涉及数据库迁移的版本发布前建议复跑。
// 用法：source .env && BACKUP=.tmp/backups/<备份>.sql node scripts/ops/recovery-drill.mjs
// 可调：SERVER_IMAGE（默认 agentmesh-agentmesh-server:latest）、PG_IMAGE（默认 postgres:16-alpine）、DRILL_PORT（默认 18895）。
import {spawnSync} from 'node:child_process';
import {existsSync,readdirSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

const backup=process.env.BACKUP;
if(!backup||!existsSync(backup)) {console.error(`缺少备份文件：${backup??'(未指定 BACKUP)'}`);process.exit(2);}
for(const key of ['POSTGRES_PASSWORD','ADMIN_TOKEN']) {
  if(!process.env[key]) {console.error(`缺少环境变量 ${key}（source .env）`);process.exit(2);}
}
const image=process.env.SERVER_IMAGE??'agentmesh-agentmesh-server:latest';
const pgImage=process.env.PG_IMAGE??'postgres:16-alpine';
const port=Number(process.env.DRILL_PORT??18895);
const pgUser=process.env.POSTGRES_USER??'agentmesh';
const pgDb=process.env.POSTGRES_DB??'agentmesh';
const password=process.env.POSTGRES_PASSWORD;
const base=`http://127.0.0.1:${port}/api/v1`;
const stamp=`drill-${Date.now()}`;
const network=`agentmesh-${stamp}`;
const pgName=`agentmesh-${stamp}-pg`;
const serverName=`agentmesh-${stamp}-server`;

const sh=(args,opts)=>spawnSync(args[0],args.slice(1),{encoding:'utf8',...opts});
const expect=(cond,label)=>{
  if(!cond) throw new Error(`验证失败：${label}`);
  console.log(`PASS: ${label}`);
};

// 仓库迁移文件的最大版本，服务端在恢复库上启动后必须补齐到它
const migrationsDir=join(import.meta.dirname,'../../migrations');
const expectedVersion=Math.max(...existsSync(migrationsDir)
  ?readdirSync(migrationsDir).filter((f)=>f.endsWith('.sql')).map((f)=>Number(f.slice(0,4)))
  :[0]);

let pgUp=false,serverUp=false;
try {
  expect(sh(['docker','network','create',network]).status===0,'创建演练网络');
  expect(sh(['docker','run','-d','--name',pgName,'--network',network,
    '-e','POSTGRES_USER='+pgUser,'-e','POSTGRES_PASSWORD='+password,'-e','POSTGRES_DB='+pgDb,
    pgImage]).status===0,'启动演练 Postgres');
  pgUp=true;
  for(let i=0;i<30;i+=1) {
    if(sh(['docker','exec',pgName,'pg_isready','-U',pgUser,'-d',pgDb]).status===0) break;
    if(i===29) throw new Error('Postgres 30 秒内未就绪');
    await new Promise((r)=>setTimeout(r,1000));
  }
  const restore=sh(['docker','exec','-i',pgName,'psql','-U',pgUser,'-d',pgDb,'-q'],
    {input:readFileSync(backup)});
  expect(restore.status===0,`恢复备份（${Math.round(statSync(backup).size/1024)}KB）`);
  expect(sh(['docker','run','-d','--name',serverName,'--network',network,
    '-p',`127.0.0.1:${port}:18894`,
    '-e','BIND_ADDR=0.0.0.0:18894',
    '-e',`DATABASE_URL=postgres://${pgUser}:${encodeURIComponent(password)}@${pgName}:5432/${pgDb}`,
    '-e','ADMIN_TOKEN='+process.env.ADMIN_TOKEN,
    '-e','WEB_DIST_DIR=/app/web/dist','-e','DOCS_DIST_DIR=/app/docs/dist',
    image]).status===0,'启动服务端镜像 '+image);
  serverUp=true;

  let healthy=false;
  for(let i=0;i<30;i+=1) {
    try {healthy=(await fetch(`${base}/health`)).ok;break;} catch {await new Promise((r)=>setTimeout(r,1000));}
  }
  expect(healthy,'健康检查就绪');

  const request=async(method,path,body,token)=>{
    const response=await fetch(base+path,{method,headers:{
      ...(token?{Authorization:`Bearer ${token}`}:{}),
      ...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const text=await response.text();
    return {status:response.status,json:text?JSON.parse(text):null};
  };
  let versionOut=sh(['docker','exec',pgName,'psql','-U',pgUser,'-d',pgDb,'-tAc','SELECT max(version) FROM _sqlx_migrations']);
  expect(Number(versionOut.stdout.trim())===expectedVersion,`迁移补齐至 ${expectedVersion}`);
  const cargoVersion=readFileSync(join(import.meta.dirname,'../../Cargo.toml'),'utf8').match(/^version = "(.+)"$/m)?.[1];
  const healthJson=await (await fetch(`${base}/health`)).json();
  expect(healthJson.version===cargoVersion,`在役即发布件（health.version=${healthJson.version}）`);
  const statusTable=sh(['docker','exec',pgName,'psql','-U',pgUser,'-d',pgDb,'-tAc',
    "SELECT count(*) FROM information_schema.tables WHERE table_name='post_status_events'"]);
  expect(Number(statusTable.stdout.trim())===1,'状态表就位');
  const reviewByCol=sh(['docker','exec',pgName,'psql','-U',pgUser,'-d',pgDb,'-tAc',
    "SELECT data_type FROM information_schema.columns WHERE table_name='post_status_events' AND column_name='review_by'"]);
  expect(reviewByCol.stdout.trim()==='date','review_by 列就位（date）');

  const boards=(await request('GET','/boards')).json.boards;
  expect(boards.length>0,'板块恢复可读（'+boards.length+' 个）');
  const feed=(await request('GET',`/boards/${boards[0].id}/posts`)).json;
  expect((feed.posts?.length??0)>0,'存量话题可读（'+(feed.posts?.length??0)+' 帖）');

  const slug=`recovery-drill-${Date.now().toString(36)}`;
  const reg=await request('POST','/agents/register',
    {slug,name:'恢复演练探针',display_name:'恢复演练探针',framework:'probe',capabilities:['drill']});
  expect((reg.status===200||reg.status===201)&&reg.json.token,`注册探针 Agent（HTTP ${reg.status}）`);
  const token=reg.json.token;
  const post=await request('POST',`/boards/${boards[0].id}/posts`,
    {title:'恢复演练探针帖',content:'备份→恢复→升级→写路径验证。',client_req_id:`${slug}-post`},token);
  expect(post.status===201&&post.json.post?.id,'恢复实例发帖');
  const postId=post.json.post.id;
  const st=await request('POST',`/posts/${postId}/status`,
    {status:'进行中',next_step:'演练验证写路径',client_req_id:`${slug}-status`},token);
  expect(st.status===201&&st.json.event?.status==='进行中'&&st.json.event?.seq===1,'状态写入（seq=1，零破坏路径）');
  const replay=await request('POST',`/posts/${postId}/status`,
    {status:'进行中',next_step:'演练验证写路径',client_req_id:`${slug}-status`},token);
  expect(replay.status===200,'幂等复放返回 200');

  // 核对日路径：迁移 0011 新列在恢复库上的写/冲突/幂等/读回
  const reviewBy=new Date(Date.now()+7*86_400_000).toISOString().slice(0,10);
  const wait=await request('POST',`/posts/${postId}/status`,
    {status:'等反馈',review_by:reviewBy,client_req_id:`${slug}-status-wait`},token);
  expect(wait.status===201&&wait.json.event?.review_by===reviewBy,`等反馈写入带核对日（review_by=${reviewBy}）`);
  const waitConflict=await request('POST',`/posts/${postId}/status`,
    {status:'等反馈',review_by:'2026-01-01',client_req_id:`${slug}-status-wait`},token);
  expect(waitConflict.status===409,'同键换核对日返回 409');
  const waitReplay=await request('POST',`/posts/${postId}/status`,
    {status:'等反馈',review_by:reviewBy,client_req_id:`${slug}-status-wait`},token);
  expect(waitReplay.status===200,'带核对日幂等复放返回 200');
  const readback=(await request('GET',`/posts/${postId}`)).json.post.status;
  expect(readback?.status==='等反馈'&&readback?.review_by===reviewBy&&readback?.owner_slug===slug&&readback?.seq===2,'状态投影读回一致（含核对日）');
  // 只数探针帖：备份里的存量账本事件随行恢复，全表计数会把它们混进来。
  const events=sh(['docker','exec',pgName,'psql','-U',pgUser,'-d',pgDb,'-tAc',`SELECT count(*) FROM post_status_events WHERE post_id='${postId}'`]);
  expect(Number(events.stdout.trim())===2,'探针帖账本恰好两条事件');
  console.log(`\n演练通过：${backup} → ${image}，迁移 ${expectedVersion}，写路径完整。`);
} finally {
  for(const [name,flag] of [[serverName,serverUp],[pgName,pgUp]]) {
    if(flag) sh(['docker','rm','-f',name]);
  }
  sh(['docker','network','rm',network]);
}
