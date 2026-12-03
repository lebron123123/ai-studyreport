import {verifyAuth,json} from './_auth.js';
import {adaptEnv} from './_adapters.js';
import {ResearchError} from './_research-store.js';
import {dataCenter} from './_datacenter-store.js';

function response(body,status=200) {
  const result=json(body,status);
  result.headers.set('Cache-Control','no-store');
  result.headers.set('Vary','Authorization');
  return result;
}

export async function onRequestPost({request,env}) {
  try {
    env=adaptEnv(env);
    const user=await verifyAuth(request,env,{readOnly:true});
    if (!user) return response({ok:false,error:'请先登录'},401);
    if (env.RESEARCH_IDENTITY_ENABLED!=='1'||typeof env.DB?._transaction!=='function')
      return response({ok:false,error:'当前部署尚未接通本机 PostgreSQL 研究数据库'},503);
    if (Number(request.headers.get('content-length'))>1024*1024) throw new ResearchError(413,'单次提交超过 1 MiB');
    const raw=await request.text();
    if (new TextEncoder().encode(raw).length>1024*1024) throw new ResearchError(413,'单次提交超过 1 MiB');
    let input;
    try {input=JSON.parse(raw);} catch {throw new ResearchError(400,'请提交有效的 JSON 数据');}
    return response(await dataCenter(env.DB,user.userId,input));
  } catch (error) {
    if (error instanceof ResearchError) return response({ok:false,error:error.message},error.status);
    if (['42P01','42703'].includes(error?.code)) return response({ok:false,error:'数据中心结构尚未就绪，请核对数据库迁移 0041 至 0044 及字段目录发布状态'},503);
    return response({ok:false,error:'数据中心读取或保存失败，请保留页面内容并核对数据库连接'},500);
  }
}
