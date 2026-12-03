import { verifyAuth, json } from './_auth.js';
import { adaptEnv } from './_adapters.js';
import { readResearchCalculation, ResearchError } from './_research-store.js';
import { FIELD_CATALOG } from './_feasibility-field-catalog.js';
import { businessCatalog, fieldStructure, readFields, saveFields } from './_feasibility-field-store.js';
import { readLegacyFieldEvidence } from './_feasibility-legacy-evidence.js';
import { readConfirmedFinancialValues } from './_feasibility-legacy-finance.js';

function response(body, status=200) {
  const result=json(body,status);
  result.headers.set('Cache-Control','no-store');
  result.headers.set('Vary','Authorization');
  return result;
}

async function handle({request,env}, write) {
  try {
    env=adaptEnv(env);
    const user=await verifyAuth(request,env,{readOnly:true});
    if (!user) return response({ok:false,error:'请先登录'},401);
    const admins=String(env.ADMIN_USERS||'').split(',').map(x=>x.trim());
    const canExportSchema=admins.includes(String(user.userId)) || admins.includes(user.username);
    const q=new URL(request.url).searchParams, view=q.get('view');
    if (!write && view==='catalog') return response({ok:true,catalog:businessCatalog,canExportSchema});
    if (['schema','mapping'].includes(view) && !canExportSchema) throw new ResearchError(403,'仅管理员可查看实际数据库结构和对应缺口');
    if (typeof env.DB?._transaction!=='function') throw new ResearchError(503,'本部署尚未连接支持事务的本地 PostgreSQL 数据库');
    if (!write && ['schema','mapping'].includes(view)) return response({ok:true,scope:'可研业务表白名单',catalogVersion:FIELD_CATALOG.version,
      capturedAt:new Date().toISOString(),rows:await fieldStructure(env.DB,view==='mapping')});
    if (!write && ['legacy','legacyVersion'].includes(view)) return response(await readLegacyFieldEvidence(env,user,q));
    if (view && !['adoption','fields','version','financeEvidence'].includes(view)) throw new ResearchError(400,'字段管理视图无效');
    if (env.RESEARCH_IDENTITY_ENABLED!=='1') throw new ResearchError(503,'本部署尚未启用研究轮次，请先配置本地研究服务');
    if (!write && view==='financeEvidence') {
      const {snapshot,...scope}=await readResearchCalculation(env.DB,user.userId,{researchId:q.get('researchId'),runId:q.get('runId'),
        epoch:Number(q.get('epoch')),snapshotId:q.get('snapshotId'),snapshotVersion:Number(q.get('snapshotVersion'))});
      const financial=await readConfirmedFinancialValues(env.DB,snapshot);
      return response({ok:true,...scope,...financial,snapshot:financial.financialDetailsStatus==='no_confirmed_snapshot'?null:
        {id:snapshot.id,version:snapshot.version,params:snapshot.params,summary:snapshot.summary}});
    }
    if (view==='financeEvidence') throw new ResearchError(400,'财务取数仅支持读取');
    if (!write) return response({...await readFields(env.DB,user.userId,q),canExportSchema});
    if (Number(request.headers.get('content-length'))>1024*1024) throw new ResearchError(413,'单次保存过大，请分组保存');
    const raw=await request.text();
    if (new TextEncoder().encode(raw).length>1024*1024) throw new ResearchError(413,'单次保存过大，请分组保存');
    let input;
    try {input=JSON.parse(raw);} catch {throw new ResearchError(400,'保存内容不是有效 JSON');}
    return response(await saveFields(env,user.userId,input));
  } catch(error) {
    if (error instanceof ResearchError) return response({ok:false,error:error.message},error.status);
    if (error?.code==='42P01' || error?.code==='42703') return response({ok:false,error:'字段数据库结构尚未就绪，请管理员核对研究表及 0039 迁移后重试'},503);
    return response({ok:false,error:'无法完成字段库操作，请保留页面输入并核查数据库连接'},500);
  }
}

export const onRequestGet=context=>handle(context,false);
export const onRequestPost=context=>handle(context,true);
