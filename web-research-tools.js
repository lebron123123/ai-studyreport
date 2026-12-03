/* 前端联网研究工具：证据候选需人工采用后，才进入可研材料状态和生成提示词。 */
(function webResearchToolsModule(global){
  "use strict";
  const state={projectId:"",evidence:[],refinements:{},loaded:false,busy:false,batchBusy:false,batchJob:null,batchRender:null};
  let fieldArchive,fieldRead;
  const BATCH_STORAGE_KEY="studyreport:webresearch:batch:v1";
  const esc=value=>String(value==null?"":value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function administrativeScope(row,ctx){
    const source=[row&&row.title,row&&row.publisher,row&&row.url].filter(Boolean).join(" "),fallback=String(ctx&&ctx.location||"");
    if(/^https?:\/\/(?:www\.)?gov\.cn\//i.test(String(row&&row.url||""))||/国务院|国家发展改革委|财政部|住房城乡建设部|国家统计局/.test(source))return {region:"全国",regionLevel:"national",regionPath:["全国"]};
    const text=source+" "+fallback,city=text.match(/([\u4e00-\u9fa5]{2,10}市)/),local=city?text.slice(text.indexOf(city[1])+city[1].length):text,street=local.match(/([\u4e00-\u9fa5]{2,8}区)[\s·、-]*([\u4e00-\u9fa5]{2,12}街道)/),district=local.match(/([\u4e00-\u9fa5]{2,8}区)/);
    if(street)return {region:street[1]+street[2],regionLevel:"street",regionPath:[city&&city[1]||"深圳市",street[1],street[2]]};
    if(district)return {region:district[1],regionLevel:"district",regionPath:[city&&city[1]||"深圳市",district[1]]};
    if(city)return {region:city[1],regionLevel:"city",regionPath:[city[1]]};
    return {region:"深圳市",regionLevel:"city",regionPath:["深圳市"]};
  }
  function projectContext(extra){
    const p=typeof project!=='undefined'?project:(global.project||{}),workflow=typeof projectWorkflow!=='undefined'?projectWorkflow:(global.projectWorkflow||{});
    const activeId=typeof currentProjectId!=='undefined'?currentProjectId:global.currentProjectId;
    return Object.assign({projectId:String(activeId||workflow.projectId||p.id||p.name||"current-project").slice(0,120),projectName:p.name||"",location:p.location||"",projectType:global.calcType||(global.calcResult&&global.calcResult.__ctype)||global.rptCtype||"rent",businessScenario:p.businessScenario||(global.aiReportExtracted&&global.aiReportExtracted.businessScenario)||""},extra||{});
  }
  async function api(body,{signal}={}){
    const response=await fetch("/api/webresearch",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},typeof global.authHeaders==="function"?global.authHeaders():{}),body:JSON.stringify(body),signal});
    const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||"联网研究失败");return data;
  }
  function fieldScope(){const t=global.ResearchUI?.active()?global.ResearchUI.capture('export'):null;return t?{userId:t.userId,researchId:t.researchId,runId:t.runId,epoch:t.epoch}:null;}
  function fieldScopeKey(){return JSON.stringify([projectContext().projectId,fieldScope()]);}
  function sameScope(a,b){return !!a&&!!b&&Number(a.userId)===Number(b.userId)&&a.researchId===b.researchId&&a.runId===b.runId&&Number(a.epoch)===Number(b.epoch);}
  function captureContext(extra){return Object.assign(projectContext(extra),{researchScope:fieldScope(),identityKey:fieldScopeKey()});}
  function assertContext(ctx){if(!ctx||ctx.identityKey!==fieldScopeKey())throw new Error('项目或研究轮次已切换，请回到原轮次后手动继续；旧结果已保留。');}
  async function reviewIndicator(id,code,fact,expectedScope){
    const ctx=captureContext();
    if(expectedScope?.legacy ? ctx.researchScope||ctx.projectId!==expectedScope.projectId : !sameScope(ctx.researchScope,expectedScope))
      throw new Error('项目或轮次已切换，请重新打开清单');
    const result=await api({action:'reviewIndicator',id,code,fact,projectId:ctx.projectId,researchScope:ctx.researchScope});
    assertContext(ctx);
    return result;
  }
  function scopedRows(rows,scope){return rows.filter(row=>{const origin=row.metadata?.researchScope;return !scope||!origin||(Number(origin.userId)===Number(scope.userId)&&origin.researchId===scope.researchId);}).map(row=>{
    if(row.status!=='approved')return row;
    if(scope&&!sameScope(row.adoptionScope,scope)||!scope&&row.metadata?.researchScope)return {...row,status:'candidate',adoptionScope:null,logicIds:[],bindings:[],scopeNotice:'历史资料需要在本轮重新确认'};
    return row;
  });}
  function fieldEvidence(){
    return fieldArchive?.key===fieldScopeKey()?{scope:fieldArchive.scope,rows:fieldArchive.rows.filter(row=>row.status!=='rejected')}:null;
  }
  function fieldRows(data,scope){
    const rows=new Map((data.evidence||[]).map(row=>[row.id,row]));
    for(const row of data.indicatorEvidence||[])if(!rows.has(row.id))rows.set(row.id,row);
    return scopedRows([...rows.values()],scope);
  }
  async function loadFieldEvidence({force=false}={}){
    const ctx=captureContext();
    if(!ctx.researchScope)return null;
    if(!force&&fieldEvidence())return fieldEvidence();
    if(fieldRead?.key===ctx.identityKey)return fieldRead.promise;
    const previous=fieldArchive;
    const query={action:'listEvidence',projectId:ctx.projectId,researchScope:ctx.researchScope,includeIndicators:true};
    const request={key:ctx.identityKey};
    request.promise=api(query,{signal:global.AbortSignal?.timeout?.(6000)}).then(data=>{
      assertContext(ctx);
      // A regular archive reload may already have delivered a newer snapshot.
      if(fieldArchive===previous||fieldArchive?.key!==request.key)
        fieldArchive={key:request.key,scope:ctx.researchScope,rows:fieldRows(data,ctx.researchScope)};
      return fieldEvidence();
    }).finally(()=>{if(fieldRead===request)fieldRead=null;});
    fieldRead=request;
    return request.promise;
  }
  async function loadEvidence(force){
    const ctx=projectContext();if(!force&&state.loaded&&state.projectId===ctx.projectId&&state.fieldScopeKey===fieldScopeKey())return state.evidence;
    const identity=fieldScopeKey(),scope=fieldScope();
    const [data,refined]=await Promise.all([api({action:"listEvidence",projectId:ctx.projectId,researchScope:scope,includeIndicators:!!scope}),api({action:"listRequirementRefinements",projectId:ctx.projectId,researchScope:scope})]);
    if(identity!==fieldScopeKey())throw new Error('研究轮次已切换，本次网页结果保留在原研究，请重新读取。');
    state.projectId=ctx.projectId;state.evidence=scopedRows(data.evidence||[],scope);state.refinements=refined.refinements||{};state.loaded=true;state.fieldScope=scope;state.fieldScopeKey=identity;
    fieldArchive={key:identity,scope,rows:fieldRows(data,scope)};
    if(scope)global.GaibaoSectionDataWorkflow?.notify('search','updated','网页来源已更新，具体数字仍需核实。',true);
    else if(ctx.projectId && ctx.projectId!=='current-project')global.GaibaoSectionDataUI?.fieldsChanged({projectId:ctx.projectId});
    return state.evidence;
  }
  function evidenceIsCurrent(){return state.projectId===projectContext().projectId&&(!global.ResearchUI?.active()||state.fieldScopeKey===fieldScopeKey());}
  function approved(){
    return evidenceIsCurrent()?state.evidence.filter(row=>row.status==='approved'&&
      !global.GaibaoSectionDataSources?.exactWebRule?.(row,global.GaibaoSectionDataStandard)):[];
  }
  function evidenceByRule(){
    const out={};for(const row of approved()){const ids=Array.isArray(row.logicIds)&&row.logicIds.length?row.logicIds:[row.logic_id];for(const id of ids){if(!id)continue;if(!out[id])out[id]=[];out[id].push({kind:"web_search",title:row.title,url:row.url,authorityLevel:row.authority_level,confidence:row.confidence,source:"web_evidence"});}}return out;
  }
  function materialContext(){if(!evidenceIsCurrent()){loadEvidence(true).then(()=>{if(typeof global.airApplyDocMaterialStatuses==="function")global.airApplyDocMaterialStatuses();}).catch(()=>{});return {hasWebEvidence:false,evidenceByRule:{},webEvidence:[],requirementOverrides:{}};}const rows=approved();return {hasWebEvidence:rows.length>0,evidenceByRule:evidenceByRule(),webEvidence:rows,requirementOverrides:state.refinements||{}};}
  function sectionRows(chapter,section){return approved().filter(x=>(!chapter||x.chapter===chapter)&&(!section||x.section===section));}
  function contextForSection(chapter,section,collector){
    const rows=sectionRows(chapter,section).slice(0,8);if(!rows.length)return "";
    if(collector)collector.webEvidence=rows.map(x=>({id:x.id,title:x.title,url:x.url,publisher:x.publisher,authority:x.authority_level,confidence:x.confidence,verification:x.verification_status,fetchedAt:x.fetched_at||"",version:x.version||x.fetched_at||null,excerpt:String(x.content_text||x.excerpt||'').slice(0,900)}));
    return "\n\n【已人工采用的联网证据】\n仅使用下列证据支持可核验事实；不得把网页摘要扩写成未出现的数字。正文涉及事实时注明来源机构和统计期；不同来源冲突时说明差异。\n"+rows.map((x,i)=>(i+1)+". "+x.title+"｜"+(x.publisher||"来源机构待识别")+"｜权威度"+(x.authority_level||"D")+"｜"+(x.published_at||"未标明发布日期")+"\n网址："+x.url+"\n摘要："+String(x.content_text||x.excerpt||"").slice(0,900)).join("\n\n");
  }
  function injectStyle(){
    if(document.getElementById("wrStyle"))return;const style=document.createElement("style");style.id="wrStyle";style.textContent='.wr-overlay{position:fixed;inset:0;background:rgba(20,45,70,.32);z-index:10020;display:grid;place-items:center;padding:24px}.wr-modal{width:min(980px,95vw);max-height:88vh;overflow:auto;background:#fff;border-radius:12px;box-shadow:0 20px 60px rgba(20,50,80,.28);padding:20px}.wr-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;border-bottom:1px solid #dce6ef;padding-bottom:12px}.wr-head h3{margin:0;color:#164c78}.wr-close{border:0;background:transparent;font-size:24px;cursor:pointer}.wr-result{border:1px solid #d9e5ef;border-radius:9px;padding:12px 14px;margin-top:10px}.wr-result.approved{background:#eef8f2;border-color:#9ed0b1}.wr-meta{font-size:11px;color:#687f93;margin:5px 0}.wr-actions{display:flex;gap:7px;margin-top:9px;flex-wrap:wrap}.wr-pill{font-size:10px;border-radius:10px;padding:2px 7px;background:#eaf3fb;color:#236797}.air-web-search{border:1px solid #4a91c8;background:#eef7fd;color:#17649b;border-radius:14px;padding:3px 8px;cursor:pointer;font-size:10.5px}.wr-batch-modal{width:min(1120px,96vw);padding-bottom:74px;position:relative}.wr-batch-progress{margin:14px 0;padding:12px;background:#f4f8fc;border-radius:9px;display:grid;grid-template-columns:1fr auto;gap:8px}.wr-batch-progress>div{grid-column:1/-1;height:7px;background:#dce8f2;border-radius:9px;overflow:hidden}.wr-batch-progress i{display:block;height:100%;background:#2d7eb8;transition:width .25s}.wr-batch-summary{padding:10px 12px;border-left:3px solid #2d7eb8;background:#f8fbfd}.wr-batch-group{border:1px solid #d9e5ef;border-radius:9px;margin-top:10px}.wr-batch-group>summary{cursor:pointer;padding:11px 13px;display:flex;justify-content:space-between;gap:12px}.wr-batch-need{padding:8px 13px;background:#f7f9fb;color:#687f93;font-size:11px}.wr-batch-result{display:grid;grid-template-columns:22px 1fr;gap:8px;cursor:pointer;margin:9px 12px}.wr-batch-result>span{display:grid;gap:4px}.wr-batch-result a{width:max-content;color:#17649b}.wr-batch-empty{padding:16px;color:#9b3d37}.wr-batch-footer{position:sticky;bottom:-20px;margin:18px -20px -74px;padding:13px 20px;background:#fff;border-top:1px solid #d9e5ef;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.wr-batch-selected{margin-left:auto;color:#47677f}.wr-live-ledger{display:grid;grid-template-columns:minmax(440px,1.08fr) minmax(330px,.92fr);gap:12px;margin-top:12px;min-height:285px}.wr-ledger-pane,.wr-detail-pane{border:1px solid #d9e5ef;border-radius:9px;overflow:hidden;background:#fff}.wr-pane-title{padding:9px 12px;background:#eef5fa;color:#174f78;font-weight:700;border-bottom:1px solid #d9e5ef}.wr-ledger-scroll{max-height:330px;overflow:auto}.wr-ledger-table{width:100%;border-collapse:collapse;font-size:11px}.wr-ledger-table th{position:sticky;top:0;background:#f7f9fb;color:#567086;text-align:left;padding:7px 8px;border-bottom:1px solid #d9e5ef}.wr-ledger-table td{padding:7px 8px;border-bottom:1px solid #e4ebf1;vertical-align:top}.wr-ledger-row{cursor:pointer}.wr-ledger-row:hover,.wr-ledger-row.active{background:#edf6fd}.wr-ledger-status{white-space:nowrap;font-weight:600}.wr-ledger-status.done{color:#278356}.wr-ledger-status.running{color:#2375ad}.wr-ledger-status.waiting{color:#7a8d9c}.wr-ledger-status.empty{color:#a45f28}.wr-detail-body{max-height:330px;overflow:auto;padding:12px}.wr-detail-query{padding:9px;background:#f7f9fb;border-radius:7px;margin-bottom:9px;white-space:pre-wrap}.wr-detail-source{border-top:1px solid #e2eaf0;padding:9px 0}.wr-detail-source:first-of-type{border-top:0}.wr-detail-source a{color:#17649b}.wr-detail-source p{margin:5px 0;color:#4e6679;line-height:1.55}@media(max-width:820px){.wr-live-ledger{grid-template-columns:1fr}.wr-ledger-pane,.wr-detail-pane{min-height:230px}}';document.head.appendChild(style);
  }
  function openRequirementRefinement(requirement,onSaved){
    if(!requirement)return;const context=captureContext();injectStyle();document.getElementById("wrRequirementModal")?.remove();const overlay=document.createElement("div");overlay.id="wrRequirementModal";overlay.className="wr-overlay";const channels=[['knowledge_base','知识库'],['provider','数据接口'],['web_search','联网检索'],['manual_upload','人工材料'],['calculation_engine','测算引擎'],['derived_section','其他章节']],selected=new Set(requirement.allowedChannels||[]);
    overlay.innerHTML='<section class="wr-modal" style="width:min(760px,95vw)"><div class="wr-head"><div><h3>精化数据需求 · v'+Number(requirement.refinementVersion||0)+'</h3><div class="wr-meta">保存后只影响本项目这一逻辑项；系统会据此重算检索词和来源通道，不会无边界扩大网搜。</div></div><button class="wr-close">×</button></div><div style="display:grid;gap:10px;margin-top:14px"><label>真正需要的字段（逗号分隔）<input id="wrReqFields" style="width:100%" value="'+esc((requirement.fields||[]).map(x=>x.label).join('，'))+'"></label><label>地域范围<input id="wrReqGeo" style="width:100%" value="'+esc(requirement.geoScope?.value||'')+'"></label><label>最长数据时效（月）<input id="wrReqAge" type="number" min="1" max="240" value="'+esc(requirement.timeScope?.maxAgeMonths||36)+'"></label><label>允许来源通道<div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:5px">'+channels.map(([key,label])=>'<label><input type="checkbox" data-wr-channel="'+key+'" '+(selected.has(key)?'checked':'')+'> '+label+'</label>').join('')+'</div></label><label>最低质量分<input id="wrReqScore" type="number" min="60" max="100" value="'+esc(requirement.quality?.minScore||80)+'"></label><label>本次调整原因 / 反馈<textarea id="wrReqFeedback" rows="3" style="width:100%" placeholder="例如：不要泛搜行业材料，只要龙华区近12个月官方租金样本"></textarea></label><div class="wr-actions"><button class="btn wr-req-save">保存为下一版精确需求</button><button class="btn ghost wr-close2">取消</button></div></div></section>';
    document.body.appendChild(overlay);const close=()=>overlay.remove();overlay.querySelector('.wr-close').onclick=close;overlay.querySelector('.wr-close2').onclick=close;overlay.onclick=e=>{if(e.target===overlay)close();};overlay.querySelector('.wr-req-save').onclick=async event=>{const button=event.currentTarget,labels=overlay.querySelector('#wrReqFields').value.split(/[，,；;\n]/).map(x=>x.trim()).filter(Boolean),allowedChannels=[...overlay.querySelectorAll('[data-wr-channel]:checked')].map(x=>x.dataset.wrChannel);button.disabled=true;button.textContent='保存中…';try{assertContext(context);const data=await api(Object.assign({},context,{action:'refineRequirement',logicId:requirement.ruleId,feedback:overlay.querySelector('#wrReqFeedback').value,requirement:{fields:labels.map((label,index)=>({key:'custom'+(index+1),label,dataType:'mixed',required:true})),timeScope:Object.assign({},requirement.timeScope,{maxAgeMonths:Number(overlay.querySelector('#wrReqAge').value)||36}),geoScope:Object.assign({},requirement.geoScope,{value:overlay.querySelector('#wrReqGeo').value.trim()}),allowedChannels,quality:Object.assign({},requirement.quality,{minScore:Number(overlay.querySelector('#wrReqScore').value)||80}),budget:requirement.budget}}));assertContext(context);state.refinements[requirement.ruleId]=data.refinement;close();if(onSaved)onSaved(data.refinement);}catch(error){button.disabled=false;button.textContent='保存失败：'+error.message;}};
  }
  async function setStatus(id,status,logicIds,options){const ctx=options?.context||captureContext();assertContext(ctx);logicIds=Array.isArray(logicIds)?logicIds:[logicIds].filter(Boolean);await api({...ctx,action:"setEvidenceStatus",id,status,logicIds});assertContext(ctx);if(!(options&&options.skipReload))await loadEvidence(true);assertContext(ctx);}
  function classifyWebEvidence(row,target){
    const text=[row&&row.title,target&&target.chapter,target&&target.section,target&&target.requirement].filter(Boolean).join(" ");
    if(/国土空间|专项规划|发展规划|建设规划|规划文件|规划纲要/.test(text))return {wikiKind:"policy",webCategory:"规划文件"};
    if(/政策|办法|规定|条例|通知|公告|实施细则|指导意见/.test(text))return {wikiKind:"policy",webCategory:"政策制度"};
    if(/统计|人口|普查|年鉴|常住人口|就业人口/.test(text))return {wikiKind:"report",webCategory:"统计数据"};
    if(/租金|售价|房价|市场|成交|供需|库存|去化|竞品/.test(text))return {wikiKind:"report",webCategory:"市场数据"};
    if(/项目|宗地|地块|招标|环评|施工|竣工|批复/.test(text))return {wikiKind:"case",webCategory:"项目资料"};
    return {wikiKind:"report",webCategory:"研究资料"};
  }
  function knowledgeContributionItem(row,target){
    const ctx=projectContext(),title=String(row.title||"联网检索依据").trim(),authority=row.authorityLevel||row.authority_level||"D",published=row.publishedAt||row.published_at||"未标明",publisher=row.publisher||"来源机构待识别",text=String(row.contentText||row.content_text||row.snippet||row.excerpt||"暂无摘要").trim(),classification=classifyWebEvidence(row,target||{}),bindings=Array.isArray(target&&target.bindings)?target.bindings:[];
    const scope=administrativeScope(row,ctx);
    const chapterText=bindings.length?bindings.map(x=>String(x.chapter||"")+"｜"+String(x.section||"")).filter(Boolean).join("；"):String(target&&target.chapter||"")+"｜"+String(target&&target.section||"");
    const logicIds=[...(target&&Array.isArray(target.logicIds)?target.logicIds:[]),...bindings.flatMap(x=>Array.isArray(x.logicIds)?x.logicIds:[])].filter((x,i,a)=>x&&a.indexOf(x)===i);
    return {kind:"wiki",title:("联网依据｜"+title).slice(0,120),content:["【联网检索待审核材料】","业务分类："+classification.webCategory,"对应章节："+chapterText,"发布/来源机构："+publisher,"发布日期/统计期："+published,"权威等级："+authority,"适用区域："+scope.region,"交叉核验："+(row.verificationStatus||row.verification_status||"single"),"原始网址："+String(row.url||""),"","【网页正文或检索摘要】",text].join("\n").slice(0,180000),source_ref:String(row.url||"").slice(0,500),region:scope.region,project_type:String(ctx.businessScenario||ctx.projectType||"").slice(0,40),meta:{wikiKind:classification.wikiKind,category:classification.webCategory,webCategory:classification.webCategory,sourceChannel:"web_research",tags:[classification.webCategory,"联网检索","可研依据",scope.region,String(target&&target.chapter||""),String(target&&target.section||"")].filter(Boolean),issuer:publisher,authorityLevel:authority,publishedAt:published,regionLevel:scope.regionLevel,regionPath:scope.regionPath,businessScenario:ctx.businessScenario||"",webEvidenceId:row.evidenceId||row.id||"",reportBindings:bindings.length?bindings:[{chapter:target&&target.chapter||"",section:target&&target.section||"",logicIds}],logicIds,idempotencyKey:"web:"+String(row.evidenceId||row.id||row.url||"").slice(0,110)}};
  }
  async function submitKnowledgeReview(row,target,options){
    options=options||{};
    if(options.context)assertContext(options.context);
    let enriched=row;
    if(options.fetchFullText!==false&&!row.contentText&&!row.content_text&&row.url){try{const fetched=await api({action:"fetch",url:row.url,evidenceId:row.evidenceId||row.id}),text=fetched.document&&fetched.document.text;if(text)enriched={...row,contentText:text};}catch(e){}}
    if(options.context)assertContext(options.context);
    const response=await fetch("/api/contributions",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},typeof global.authHeaders==="function"?global.authHeaders():{}),body:JSON.stringify({action:"submit",item:knowledgeContributionItem(enriched,target)})});
    const data=await response.json().catch(()=>({ok:false,error:"知识库审核提交返回格式异常"}));if(!response.ok||!data.ok)throw new Error(data.error||"提交知识库审核失败");return data;
  }
  function highValueEntries(job,levels){
    const wanted=new Set(levels||["A","B"]),byUrl=new Map();
    (job&&job.outputs||[]).forEach((output,index)=>(output&&output.results||[]).forEach(row=>{const authority=row.authorityLevel||row.authority_level||"D",url=String(row.url||"").trim();if(!wanted.has(authority)||!url)return;const target=(output&&output.target)||job.targets[index]||{};if(!byUrl.has(url))byUrl.set(url,{row,target:{...target,bindings:[]},occurrences:[]});const entry=byUrl.get(url),binding={chapter:target.chapter||"",section:target.section||"",logicIds:target.logicIds||[]};entry.occurrences.push({row,target,index});entry.target.bindings.push(binding);}));
    return [...byUrl.values()];
  }
  async function depositHighValue(job,levels,options){
    options=options||{};if(job.context)assertContext(job.context);const entries=highValueEntries(job,levels),results=await runLimited(entries,Math.min(4,Number(options.concurrency)||3),async entry=>{try{const data=await submitKnowledgeReview(entry.row,entry.target,{fetchFullText:options.fetchFullText===true,context:job.context}),pipelineStatus=data.status||"pending";entry.occurrences.forEach(x=>{x.row.knowledgeDeposit={status:data.existing?"existing":"submitted",pipelineStatus,targetModule:data.target_module||"",targetRef:data.target_ref||"",id:data.id||"",auto:!!options.auto,at:Date.now()};});return {ok:true,existing:!!data.existing,status:pipelineStatus};}catch(error){entry.occurrences.forEach(x=>{x.row.knowledgeDeposit={status:"failed",error:error.message||String(error),auto:!!options.auto,at:Date.now()};});return {ok:false,error:error.message||String(error)};}});if(options.persist!==false)persistBatchJob(job);return {total:entries.length,submitted:results.filter(x=>x&&x.ok&&!x.existing).length,existing:results.filter(x=>x&&x.ok&&x.existing).length,pending:results.filter(x=>x&&x.ok&&x.status==="pending").length,approved:results.filter(x=>x&&x.ok&&x.status==="approved").length,failed:results.filter(x=>x&&!x.ok).length};
  }
  // An archive is detached from the live job: review must never resume search or alter report state.
  function savedEvidenceArchive(projectId,job,evidence){
    const outputs=job&&job.projectId===projectId?JSON.parse(JSON.stringify(job.outputs||[])).filter(Boolean):[];
    (evidence||[]).forEach(row=>{
      if(row.project_id&&row.project_id!==projectId)return;
      const bindings=row.bindings?.length?row.bindings:[{chapter:row.chapter||'',section:row.section||''}];
      bindings.forEach(binding=>outputs.push({target:binding,results:[{...row,authorityLevel:row.authorityLevel||row.authority_level,snippet:row.snippet||row.excerpt}]}));
    });
    outputs.forEach(output=>{output.results=(output.results||[]).filter(row=>/^https?:\/\//i.test(String(row.url||'')));});
    return {projectId,targets:[],outputs};
  }
  async function openSavedEvidence(legacy){
    document.getElementById('wrSavedEvidence')?.remove();
    const overlay=document.createElement('div');overlay.id='wrSavedEvidence';overlay.className='air-modal-overlay';
    overlay.innerHTML='<div class="air-modal-card" style="max-height:85vh;overflow:auto;overscroll-behavior:contain"><div class="air-modal-head"><b>已保存检索来源 · 只读</b><button data-close>关闭</button></div><p>此处不会重新检索、采用依据或生成报告。检索候选不等于正文已引用；可单独提交后台知识库审核。</p><div data-status role="status">正在读取已保存来源…</div><div data-sources></div><button class="btn" data-submit disabled>提交 A/B 级来源到后台审核</button></div>';
    document.body.appendChild(overlay);overlay.querySelector('[data-close]').onclick=()=>overlay.remove();
    const ctx=captureContext(),sourceProjectId=legacy?'current-project':ctx.projectId,status=overlay.querySelector('[data-status]'),button=overlay.querySelector('[data-submit]');
    const legacyButton=document.createElement('button');legacyButton.className='btn ghost';legacyButton.textContent=legacy?'返回本项目来源':'查看旧版未归属来源（不可视为本项目已引用）';legacyButton.onclick=()=>openSavedEvidence(!legacy);overlay.querySelector('.air-modal-card').appendChild(legacyButton);
    let evidence=[],loadError='',resolvedProjectId=sourceProjectId;
    try{const data=await api({action:'listEvidence',projectId:sourceProjectId,...(!legacy?{researchScope:ctx.researchScope}:{})});evidence=data.evidence||[];resolvedProjectId=data.projectId||sourceProjectId;}catch(error){loadError='后台来源读取失败：'+error.message+'。以下仅显示本机缓存；可关闭后重试。';}
    const archive=savedEvidenceArchive(resolvedProjectId,null,evidence);if(ctx.researchScope&&!legacy&&sourceProjectId!==resolvedProjectId)archive.outputs.push(...savedEvidenceArchive(sourceProjectId,null,evidence).outputs);archive.context=ctx;const localArchive=savedEvidenceArchive(sourceProjectId,restoreBatchJob(),[]);archive.outputs.push(...localArchive.outputs);try{const old=JSON.parse(localStorage.getItem(BATCH_STORAGE_KEY)||'null');archive.outputs.push(...savedEvidenceArchive(sourceProjectId,old,[]).outputs);}catch(_){}const entries=highValueEntries(archive,['A','B','C','D']);
    status.textContent=loadError||((legacy?'旧版未记录项目归属，以下不可认定为本项目来源。':'')+'共 '+entries.length+' 个已保存来源；提交后仍需管理员审核。');
    overlay.querySelector('[data-sources]').innerHTML=entries.length?entries.map(({row,target})=>'<details><summary>'+esc(row.title||row.url)+' · '+esc(row.status||'检索候选')+'</summary><p>'+esc(target.bindings.map(x=>[x.chapter,x.section].filter(Boolean).join(' / ')).filter((x,i,a)=>a.indexOf(x)===i).join('；'))+'</p><a target="_blank" rel="noopener noreferrer" href="'+esc(row.url)+'">查看原始来源</a><p>'+esc(row.snippet||row.excerpt||'暂无摘要')+'</p></details>').join(''):'<p>没有可读取的已保存来源。不自动补搜，也不会更改正文。</p>';
    button.disabled=!highValueEntries(archive,['A','B']).length;
    button.onclick=async()=>{
      if(!batchIsCurrent({context:ctx})){status.textContent='项目已切换，请关闭后重新打开。';return;}
      button.disabled=true;status.textContent='正在提交审核，不修改报告…';
      try{const result=await depositHighValue(archive,['A','B'],{persist:false,fetchFullText:false});status.textContent='新增 '+result.submitted+'，已有 '+result.existing+'，待审核 '+result.pending+'，失败 '+result.failed+'。仅保存已有正文/摘要及网址，不代表已抓取附件全文。';}
      catch(error){status.textContent='提交失败：'+error.message;}
      finally{button.disabled=false;}
    };
  }
  function base64Buffer(value){const binary=atob(value||""),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes.buffer;}
  async function extractFullText(row,button){
    button.disabled=true;const old=button.textContent;button.textContent="正在提取全文…";
    try{
      const data=await api({action:"fetch",url:row.url,evidenceId:row.evidenceId}),doc=data.document||{};let text=doc.text||"";
      if(!text&&doc.dataBase64){const buffer=base64Buffer(doc.dataBase64),type=String(doc.contentType||"");
        if(type.includes("pdf")||/\.pdf(?:$|\?)/i.test(row.url)){if(!global.pdfjsLib)await global.loadScript("pdf.min.js");global.pdfjsLib.GlobalWorkerOptions.workerSrc="pdf.worker.min.js";const pdf=await global.pdfjsLib.getDocument({data:buffer}).promise,parts=[];for(let i=1;i<=pdf.numPages;i++){const content=await (await pdf.getPage(i)).getTextContent();parts.push("[第"+i+"页]\n"+content.items.map(x=>x.str).join(" "));}text=parts.join("\n");}
        else if(type.includes("wordprocessingml")||/\.docx(?:$|\?)/i.test(row.url)){if(!global.mammoth)await global.loadScript("mammoth.min.js");text=(await global.mammoth.extractRawText({arrayBuffer:buffer})).value||"";}
      }
      if(text&&text.length>=20)await api({action:"updateEvidenceContent",evidenceId:row.evidenceId,text});else throw new Error("该文件暂未提取到可用文字，扫描版 PDF 可改为上传后 OCR");
      button.textContent="✓ 全文已入台账（"+text.length+"字）";await loadEvidence(true);
    }catch(e){button.disabled=false;button.textContent="提取失败："+e.message;setTimeout(()=>{button.textContent=old;},3500);}
  }
  function checklistButton(overlay,ctx={}){
    if(!global.GaibaoSectionDataUI?.applicable?.())return;
    const button=document.createElement('button');button.className='btn sm ghost';button.textContent='查看项目指标清单';
    button.onclick=()=>global.GaibaoSectionDataUI.open({stage:'search',sectionId:global.GaibaoSectionDataStandard?.findSection(ctx.chapter,ctx.section)?.id});
    (overlay.querySelector('.wr-batch-footer')||overlay.querySelector('.wr-head')).appendChild(button);
  }
  function resultModal(data,ctx,callback){
    injectStyle();document.getElementById("wrEvidenceModal")?.remove();const overlay=document.createElement("div");overlay.id="wrEvidenceModal";overlay.className="wr-overlay";
    const rows=data.results||[],used=data.budgetUsed||{};overlay.innerHTML='<section class="wr-modal"><div class="wr-head"><div><h3>精确联网证据候选</h3><div class="wr-meta">本轮使用 '+(used.queries||0)+' 次查询、返回 '+(used.results||0)+' 条（上限 '+(used.maxResults||5)+' 条）；'+esc(data.stopReason||"达到证据门槛或预算后自动停止")+'。只有点击“采用为本节依据”的来源才进入正式生成。</div></div><button class="wr-close">×</button></div>'+(data.errors&&data.errors.length?'<div class="wr-meta" style="color:#a36813;margin-top:9px;">部分通道不可用：'+esc(data.errors.map(x=>x.provider+" "+x.error).join("；"))+'</div>':'')+(rows.length?rows.map(row=>'<article class="wr-result" data-id="'+esc(row.evidenceId)+'"><b>'+esc(row.title)+'</b><div class="wr-meta"><span class="wr-pill">权威度 '+esc(row.authorityLevel)+'</span> <span class="wr-pill">质量 '+esc(row.qualityScore||0)+'分 / '+esc(row.qualityGrade||"D")+'</span> <span class="wr-pill">置信 '+esc(row.confidence)+'</span> '+esc(row.publisher||"")+' '+esc(row.publishedAt||"")+'</div><div>'+esc(row.snippet||"暂无摘要")+'</div><div class="wr-meta">'+esc((row.qualityReasons||[]).join("；"))+'</div><div class="wr-actions"><a class="btn sm ghost" href="'+esc(row.url)+'" target="_blank" rel="noopener">打开原网页</a><button class="btn sm ghost wr-fetch" data-id="'+esc(row.evidenceId)+'">获取网页/PDF/Word全文</button><button class="btn sm wr-approve" data-id="'+esc(row.evidenceId)+'" '+(row.meetsRequirement?'':'title="未达到自动质量门槛，请人工复核"')+'>采用为本节依据</button></div></article>').join(""):'<div style="padding:28px 0;color:#9b3d37;">当前 Provider 未返回真实候选。系统不会伪造结果，也不会自动扩大搜索；请转知识库、数据接口或人工补充。</div>')+'</section>';
    document.body.appendChild(overlay);const close=()=>overlay.remove();overlay.querySelector(".wr-close").onclick=close;overlay.onclick=e=>{if(e.target===overlay)close();};
    overlay.querySelectorAll(".wr-approve").forEach(button=>button.onclick=async()=>{button.disabled=true;button.textContent="正在采用…";try{await setStatus(button.dataset.id,"approved",ctx.logicIds&&ctx.logicIds.length?ctx.logicIds:[ctx.logicId].filter(Boolean),{context:ctx});button.closest(".wr-result").classList.add("approved");button.textContent="✓ 已采用";if(callback)callback();}catch(e){button.disabled=false;button.textContent="采用失败："+e.message;}});
    overlay.querySelectorAll(".wr-fetch").forEach(button=>button.onclick=()=>extractFullText(rows.find(x=>x.evidenceId===button.dataset.id)||{},button));
    checklistButton(overlay,ctx);
  }
  async function searchSection(options){
    options=options||{};if(state.busy)throw new Error("已有联网检索正在进行");state.busy=true;const identity=fieldScopeKey();try{
      const requirement=options.requirementSchema||null;
      if(requirement&&requirement.webAllowed===false)return {skipped:true,stopReason:"该数据需求应由项目材料、数据接口或测算引擎取得，禁止无效联网",results:[],budgetUsed:{queries:0,results:0,outputTokens:0}};
      global.GaibaoSectionDataWorkflow?.notify('search','running','正在查找公开资料，找到的数字核实后才打勾。');
      const budget=requirement&&requirement.budget||options.budget||{},ctx=captureContext(options),data=await api(Object.assign({},ctx,{action:"searchSection",query:options.query||requirement&&requirement.query||"",requirementSchema:requirement,budget,maxQueries:Math.max(1,Math.min(Number(options.maxQueries||budget.maxQueries)||1,2)),maxResults:Math.max(1,Math.min(Number(options.maxResults||budget.maxResults)||5,8)),logicId:options.logicId||"",logicIds:options.logicIds||[],requiredSources:options.requiredSources||""}));
      if(identity!==fieldScopeKey())throw new Error('已切换研究，本次结果保留，未写入当前指标清单。');
      await loadEvidence(true);if(options.review!==false)resultModal(data,ctx,options.onAdopt);return data;
    }catch(error){if(identity===fieldScopeKey())global.GaibaoSectionDataWorkflow?.notify('search','failed',error.message);throw error;}finally{state.busy=false;}
  }
  async function searchFromButton(button,onAdopt){
    const logicIds=String(button.dataset.ruleId||"").split(",").filter(Boolean),logicId=logicIds[0]||"";
    let requirementSchema=null;try{requirementSchema=JSON.parse(decodeURIComponent(button.dataset.requirementSchema||"null"));}catch(e){}
    button.disabled=true;const old=button.textContent;button.textContent="正在检索…";
    try{return await searchSection({logicId,logicIds,chapter:button.dataset.chapter||"",section:button.dataset.section||"",query:button.dataset.query||"",requirementSchema,requiredSources:button.dataset.requiredSources||"",onAdopt});}
    finally{button.disabled=false;button.textContent=old;}
  }
  function buildBatchTargets(items){
    const groups=new Map();
    for(const item of (Array.isArray(items)?items:[])){
      if(!Array.isArray(item.missing)||!item.missing.includes("web_search"))continue;
      const exact=item.dataRequirement||null;if(exact&&exact.webAllowed===false)continue;
      const chapter=String(item.chapter||"").trim(),section=String(item.section||item.title||"").trim(),fixedKey=exact?.searchTargetKey||exact?.fixedFieldCode,key=chapter+"\u0000"+section+(fixedKey?'\u0000'+fixedKey:'');
      if(!groups.has(key))groups.set(key,{chapter,section,logicIds:[],requiredSources:[],requirements:[],sourceNos:[],titles:[]});
      const group=groups.get(key);
      if(item.ruleId&&!group.logicIds.includes(item.ruleId))group.logicIds.push(item.ruleId);
      const need=String(item.requiredSources||"").trim();if(need&&!group.requiredSources.includes(need))group.requiredSources.push(need);
      if(exact&&!group.requirements.some(x=>x.requirementId===exact.requirementId))group.requirements.push(exact);
      if(item.sourceNo!=null&&!group.sourceNos.includes(item.sourceNo))group.sourceNos.push(item.sourceNo);
      const title=String(item.title||"").trim();if(title&&!group.titles.includes(title))group.titles.push(title);
    }
    const rank={A:4,B:3,C:2,D:1},sectionTargets=[...groups.values()].map((group,index)=>{
      const decisions=group.requirements.map(x=>x.decision).filter(Boolean),reuseKeys=[...new Set(decisions.map(x=>x.reuseKey).filter(Boolean))],fields=[],fieldKeys=new Set(),queryTerms=[];
      group.requirements.forEach(req=>{(req.fields||[]).forEach(field=>{const key=String(field.key||field.label||"");if(key&&!fieldKeys.has(key)){fieldKeys.add(key);fields.push(field);}});(req.queryTerms||[]).forEach(term=>{if(term&&!queryTerms.includes(term))queryTerms.push(term);});});
      const qualities=group.requirements.map(x=>x.quality||{}),minAuthority=qualities.map(x=>x.minAuthority||"D").sort((a,b)=>(rank[b]||0)-(rank[a]||0))[0]||"A",maxAge=group.requirements.map(x=>Number(x.timeScope?.maxAgeMonths)).filter(Number.isFinite),primary=group.requirements.slice().sort((a,b)=>Number(b.decision?.priority||0)-Number(a.decision?.priority||0))[0]||{};
      const target={...group,index,bindings:[{chapter:group.chapter,section:group.section,logicIds:group.logicIds.slice()}],requirement:group.requirements.map(x=>x.evidenceGoal).filter(Boolean).join("；")||group.titles.join("；")||"本节公开依据",query:group.requirements.map(x=>x.query).filter(Boolean).join("；").slice(0,180),reuseKey:reuseKeys.length===1?reuseKeys[0]:"",decisionPriority:Math.max(0,...decisions.map(x=>Number(x.priority)||0)),decisionReasons:[...new Set(decisions.map(x=>x.reason).filter(Boolean))],budget:{maxQueries:1,maxResults:5,maxOutputTokens:900,maxSourcesAccepted:2},quality:{minScore:Math.max(80,...qualities.map(x=>Number(x.minScore)||0)),minAuthority,requireCrossCheck:qualities.some(x=>x.requireCrossCheck)}};
      target.requirementSchema={...primary,requirementId:"batch:"+(target.reuseKey||group.logicIds.join("+")),ruleId:group.logicIds[0]||"",fields:fields.slice(0,20),queryTerms:queryTerms.slice(0,12),query:target.query,budget:target.budget,quality:target.quality,timeScope:{...(primary.timeScope||{}),maxAgeMonths:maxAge.length?Math.min(...maxAge):primary.timeScope?.maxAgeMonths},decision:{...(primary.decision||{}),priority:target.decisionPriority,reuseKey:target.reuseKey}};return target;
    });
    const consolidated=[];
    for(const target of sectionTargets){const existing=target.reuseKey&&consolidated.find(x=>x.reuseKey===target.reuseKey);if(!existing){consolidated.push(target);continue;}existing.logicIds.push(...target.logicIds.filter(id=>!existing.logicIds.includes(id)));existing.requiredSources.push(...target.requiredSources.filter(x=>!existing.requiredSources.includes(x)));existing.requirements.push(...target.requirements.filter(req=>!existing.requirements.some(x=>x.requirementId===req.requirementId)));existing.sourceNos.push(...target.sourceNos.filter(x=>!existing.sourceNos.includes(x)));existing.titles.push(...target.titles.filter(x=>!existing.titles.includes(x)));existing.bindings.push(...target.bindings);existing.decisionPriority=Math.max(existing.decisionPriority,target.decisionPriority);existing.requirement=[existing.requirement,target.requirement].filter((x,i,a)=>x&&a.indexOf(x)===i).join("；");}
    consolidated.sort((a,b)=>b.decisionPriority-a.decisionPriority||Math.min(...a.sourceNos)-Math.min(...b.sourceNos));return consolidated.map((target,index)=>({...target,index}));
  }
  function batchSearchQuery(target){
    if(String(target&&target.query||"").trim())return String(target.query).replace(/\s+/g," ").slice(0,180);
    const ctx=projectContext(),parts=[ctx.location,target.chapter,target.section,...(target.titles||[]).slice(0,2),"官方 原始发布页"].filter(Boolean);
    return parts.join(" ").replace(/\s+/g," ").slice(0,160);
  }
  function batchDecisionLabel(target){
    const priority=Math.max(0,Number(target&&target.decisionPriority)||0),level=priority>=90?"核心":priority>=75?"重要":"支撑";
    return level+" · "+priority+"分"+(target&&target.bindings&&target.bindings.length>1?" · 已复用到"+target.bindings.length+"个小节":"");
  }
  function batchFailure(output){if(!output||output.results?.length)return '';return output.error||(output.errors||[]).map(x=>x.provider+'：'+x.error).join('；');}
  function indicatorResultStatus(output){
    if(!output)return 'pending';
    const receipt=output.receipt;
    const target=output.target?.requirementSchema;
    if(!receipt?.runId||!receipt.provider||receipt.completedQueries!==1||
      receipt.executedQueries?.length!==1||receipt.executedQueries[0]!==output.target?.query||
      !Number.isFinite(receipt.requestedAt)||!Number.isFinite(receipt.completedAt)||receipt.completedAt<receipt.requestedAt||
      (target?.searchTargetKey&&receipt.searchTargetKey!==target.searchTargetKey))return 'failed';
    if(receipt.status==='found'&&receipt.candidateCount>0&&output.results?.length)return 'found';
    if(receipt.status==='no_match'&&receipt.candidateCount===0)return 'noMatch';
    return 'failed';
  }
  function indicatorCoverage(job){
    const counts={found:0,noMatch:0,failed:0,pending:0,checked:0};
    job.targets.forEach((_,index)=>{counts[indicatorResultStatus(job.outputs[index])]++;});
    counts.checked=counts.found+counts.noMatch;
    return counts;
  }
  async function runLimited(list,limit,worker,onProgress){
    let cursor=0,done=0;const output=new Array(list.length),count=Math.max(1,Math.min(Number(limit)||2,4));
    await Promise.all(Array.from({length:Math.min(count,list.length)},async()=>{while(cursor<list.length){const index=cursor++,item=list[index];try{output[index]=await worker(item,index);}catch(error){output[index]={target:item,error:error.message||String(error),results:[]};}done++;if(onProgress)onProgress(done,list.length,output[index]);}}));
    return output;
  }
  function batchSignature(targets){return targets.map(target=>[target.reuseKey,target.chapter,target.section,target.query,...target.logicIds,...(target.requirements||[]).map(x=>x.requirementId+"@"+(x.refinementVersion||0))].join("|")).join("\n");}
  function batchStatus(){
    const job=state.batchJob;if(!job||!batchIsCurrent(job))return null;
    return {id:job.id,status:job.status,done:job.done,total:job.targets.length,indicatorBatch:!!job.indicatorBatch,coverage:job.indicatorBatch?indicatorCoverage(job):null,continued:!!job.continued,startedAt:job.startedAt,updatedAt:job.updatedAt};
  }
  function persistBatchJob(job){
    if(!job.context?.identityKey)return;
    try{localStorage.setItem(BATCH_STORAGE_KEY+':scope:'+job.context.identityKey,JSON.stringify({id:job.id,projectId:job.projectId,context:job.context,status:job.status,targets:job.targets,outputs:job.outputs,dispatched:job.dispatched,nextIndex:job.nextIndex,done:job.done,indicatorBatch:!!job.indicatorBatch,continued:!!job.continued,signature:job.signature,concurrency:job.concurrency,maxResults:job.maxResults,startedAt:job.startedAt,updatedAt:Date.now()}));}catch(e){}
  }
  function batchIsCurrent(job){try{return !!job?.context&&job.context.identityKey===fieldScopeKey()&&(!job.indicatorBatch||job.context.username===(typeof getUser==='function'?getUser():null));}catch(_){return false;}}
  function stopChangedBatch(job){if(batchIsCurrent(job))return false;job.status='paused';persistBatchJob(job);return true;}
  function restoreBatchJob(){
    if(state.batchJob&&batchIsCurrent(state.batchJob))return state.batchJob;
    if(state.batchJob)stopChangedBatch(state.batchJob);
    let saved=null;try{saved=JSON.parse(localStorage.getItem(BATCH_STORAGE_KEY+':scope:'+fieldScopeKey())||'null');}catch(e){return null;}
    if(!saved||!batchIsCurrent(saved)||!Array.isArray(saved.targets))return null;
    saved.outputs=saved.targets.map((target,index)=>saved.outputs?.[index]||(
      saved.indicatorBatch&&saved.dispatched?.[index]
        ?{target,results:[],error:'此前已发出请求，但浏览器未收到回执。可在确认后手动重试。'}
        :null));
    saved.dispatched={};saved.done=saved.outputs.filter(Boolean).length;saved.maxResults=Math.max(1,Math.min(Number(saved.maxResults)||5,8));const firstMissing=saved.outputs.findIndex(output=>!output);saved.nextIndex=firstMissing<0?saved.targets.length:firstMissing;saved.status=saved.done>=saved.targets.length?'completed':'paused';saved.runtime={};saved.runPromise=null;state.batchJob=saved;persistBatchJob(saved);return saved;
  }
  function notifyBatch(job){
    job.updatedAt=Date.now();persistBatchJob(job);if(!batchIsCurrent(job))return;if(state.batchRender)state.batchRender();
    if(job.runtime&&typeof job.runtime.onProgress==="function")job.runtime.onProgress(batchStatus());
  }
  async function searchBatchTarget(job,target){
    assertContext(job.context);const ctx=Object.assign({},job.context,{logicId:target.logicIds[0]||"",logicIds:target.logicIds,chapter:target.chapter,section:target.section,requiredSources:target.requirement,query:target.query||[job.context.location,target.chapter,target.section,...(target.titles||[]).slice(0,2),'官方 原始发布页'].filter(Boolean).join(' ').slice(0,160)});
    const request={action:'searchSection',requirementSchema:target.requirementSchema||target.requirements&&target.requirements[0]||null,budget:target.budget,maxQueries:1,maxResults:Math.min(job.maxResults,5)};
    const data=await api(job.indicatorBatch?{...request,action:'searchIndicator',projectId:ctx.projectId,researchScope:ctx.researchScope,logicId:ctx.logicId,chapter:ctx.chapter,section:ctx.section,query:ctx.query}:{...ctx,...request});
    return {target,results:data.results||[],errors:data.errors||[],receipt:data.searchReceipt||null,provider:data.provider||"",budgetUsed:data.budgetUsed||{},stopReason:data.stopReason||""};
  }
  function startBatchJob(job){
    if(stopChangedBatch(job)||job.runPromise||job.status!=="running"||job.done>=job.targets.length)return job.runPromise;
    state.batchBusy=true;const worker=async()=>{while(job.status==="running"){
      if(stopChangedBatch(job))break;
      const index=job.nextIndex++;if(index>=job.targets.length)break;if(job.outputs[index])continue;
      if(job.indicatorBatch)(job.dispatched||={})[index]=Date.now();
      persistBatchJob(job);
      try{job.outputs[index]=await searchBatchTarget(job,job.targets[index]);if(!job.indicatorBatch&&!stopChangedBatch(job)){try{await depositHighValue({context:job.context,outputs:[job.outputs[index]],targets:[job.targets[index]]},["A"],{auto:true,fetchFullText:false,concurrency:3,persist:false});}catch(depositError){}}}catch(error){job.outputs[index]={target:job.targets[index],error:error.message||String(error),results:[]};}
      if(job.dispatched)delete job.dispatched[index];
      job.done=job.outputs.filter(Boolean).length;notifyBatch(job);
    }};
    job.runPromise=Promise.all(Array.from({length:Math.min(job.concurrency,Math.max(1,job.targets.length-job.nextIndex))},worker)).then(async()=>{
      if(job.done>=job.targets.length){job.status="completed";job.nextIndex=job.targets.length;if(batchIsCurrent(job)){try{await loadEvidence(true);}catch(e){}}}
      notifyBatch(job);return job;
    }).finally(()=>{job.runPromise=null;if(state.batchJob===job)state.batchBusy=false;});
    return job.runPromise;
  }
  function pauseBatchSearch(){const job=restoreBatchJob();if(!job||job.status!=="running")return batchStatus();job.status="paused";notifyBatch(job);return batchStatus();}
  function resumeBatchSearch(){const job=restoreBatchJob();if(!job||job.status!=="paused")return batchStatus();assertContext(job.context);if(!job.runPromise)job.nextIndex=0;job.status="running";notifyBatch(job);startBatchJob(job);return batchStatus();}
  function continueFromBatch(job,info){assertContext(job.context);if(job.continued)return;job.continued=true;notifyBatch(job);if(job.runtime&&typeof job.runtime.onContinue==="function")job.runtime.onContinue(info||{background:true});}
  function openIndicatorBatch(job){
    injectStyle();document.getElementById('wrBatchEvidenceModal')?.remove();
    const overlay=document.createElement('div');overlay.id='wrBatchEvidenceModal';overlay.className='wr-overlay';document.body.append(overlay);
    const close=()=>{if(state.batchRender===render)state.batchRender=null;overlay.remove();};
    const onCurrentBatch=action=>()=>{if(state.batchJob!==job||!batchIsCurrent(job))return close();action();};
    function render(){
      const {failed,found,noMatch,pending,checked}=indicatorCoverage(job);
      const running=job.status==='running',paused=job.status==='paused';
      const canContinue=job.runtime?.continueAfter&&typeof job.runtime.onContinue==='function'&&!job.continued;
      const continueLabel=running?'查询在后台继续，进入报告生成 →':'按现有资料进入报告生成 →';
      overlay.innerHTML='<section class="wr-modal wr-batch-modal"><div class="wr-head"><div><h3>指标批量联网查询</h3><p>已查完 '+checked+' / '+job.targets.length+' 次 · 找到网页 '+found+' 次 · 未匹配 '+noMatch+' 次 · 失败 '+failed+' 次 · 待完成 '+pending+' 次</p></div><button data-close class="wr-close" aria-label="关闭">×</button></div>'
        +'<div class="wr-ledger-scroll"><table class="wr-ledger-table"><thead><tr><th>指标</th><th>查询范围</th><th>网页候选或执行结果</th></tr></thead><tbody>'
        +job.targets.map((target,index)=>{const output=job.outputs[index],status=indicatorResultStatus(output);
          const scope=[target.requirementSchema?.geoScope?.value,target.requirementSchema?.timeScope?.period].filter(Boolean).join(' · ');
          const failure=output?.error||output?.receipt?.reason||(output?.errors||[]).map(item=>item.provider+'：'+item.error).join('；');
          const detail=status==='found'?output.results.map(row=>row.title).join('；'):({noMatch:'检索已执行，当前未找到匹配网页',pending:paused?'已暂停':'等待结果',failed:failure||'未收到可核验的查询回执'})[status];
          return '<tr><th scope="row">'+esc(target.titles.join('、'))+'</th><td>'+esc(scope||'按指标要求查询')+'</td><td>'+esc(detail)+'</td></tr>';
        }).join('')+'</tbody></table></div><div class="wr-batch-footer">'+(running||paused?'<button data-toggle class="btn sm ghost">'+(paused?'继续查询':'暂停查询')+'</button>':'')
        +(!running&&!paused&&failed?'<button data-retry class="btn sm ghost">重试失败项</button>':'')
        +'<button data-checklist class="btn sm ghost">回指标清单核对</button>'
        +(canContinue?'<button data-continue class="btn sm">'+continueLabel+'</button>':'')+'</div></section>';
      overlay.querySelector('[data-close]').onclick=close;
      overlay.querySelector('[data-checklist]').onclick=onCurrentBatch(()=>{close();global.GaibaoSectionDataUI.open({stage:'search',webReview:true});});
      overlay.querySelector('[data-toggle]')?.addEventListener('click',onCurrentBatch(()=>paused?resumeBatchSearch():pauseBatchSearch()));
      overlay.querySelector('[data-continue]')?.addEventListener('click',onCurrentBatch(()=>{
        close();
        continueFromBatch(job,{background:running,done:checked,total:job.targets.length});
      }));
      overlay.querySelector('[data-retry]')?.addEventListener('click',onCurrentBatch(()=>{
        job.outputs=job.outputs.map(output=>indicatorResultStatus(output)==='failed'?null:output);job.done=job.outputs.filter(Boolean).length;
        job.nextIndex=0;job.status='running';notifyBatch(job);startBatchJob(job);
      }));
    }
    state.batchRender=render;render();return job;
  }
  function openBatchReview(job){
    if(job.indicatorBatch)return openIndicatorBatch(job);
    injectStyle();document.getElementById("wrBatchEvidenceModal")?.remove();const overlay=document.createElement("div");overlay.id="wrBatchEvidenceModal";overlay.className="wr-overlay";document.body.appendChild(overlay);
    if(!job.autoDepositBackfillStarted){job.autoDepositBackfillStarted=true;depositHighValue(job,["A"],{auto:true,fetchFullText:false,concurrency:3}).then(()=>notifyBatch(job)).catch(()=>{});}
    const close=()=>{if(state.batchRender===render)state.batchRender=null;overlay.remove();};
    const render=()=>{
      if(!overlay.isConnected)return;const total=job.targets.length,pct=total?Math.round(job.done/total*100):100,complete=job.status==="completed",paused=job.status==="paused",outputs=job.outputs.filter(Boolean),allRows=[];
      let success=0;outputs.forEach(output=>{if(output.results&&output.results.length)success++;(output.results||[]).forEach(row=>allRows.push({...row,batchTarget:output.target}));});
      if(!Number.isInteger(job.viewIndex)||job.viewIndex<0||job.viewIndex>=total)job.viewIndex=Math.min(job.done,total-1);
      const viewIndex=Math.max(0,job.viewIndex),viewTarget=job.targets[viewIndex]||{},viewOutput=job.outputs[viewIndex],viewRows=viewOutput&&viewOutput.results||[];
      const taskStatus=index=>job.outputs[index]?(job.outputs[index].results&&job.outputs[index].results.length?{text:"已返回 "+job.outputs[index].results.length+" 条",cls:"done"}:{text:batchFailure(job.outputs[index])?'检索失败':'暂无结果',cls:"empty"}):(index<job.nextIndex?{text:paused?"请求收尾中":"正在检索",cls:"running"}:{text:paused?"已暂停":"等待中",cls:"waiting"});
      const ledgerRows=job.targets.map((target,index)=>{const status=taskStatus(index);return '<tr class="wr-ledger-row '+(index===viewIndex?'active':'')+'" data-index="'+index+'"><td>'+(index+1)+'</td><td><b>'+esc(target.chapter)+'</b><br>'+esc(target.section)+'</td><td><span class="wr-pill">'+esc(batchDecisionLabel(target))+'</span><br>'+esc(target.requirement||target.titles.join("；")||"公开依据")+'</td><td><span class="wr-ledger-status '+status.cls+'">'+status.text+'</span></td></tr>';}).join("");
      const detailSources=viewRows.length?viewRows.map((row,index)=>{const dep=row.knowledgeDeposit||{},depText=dep.status==="submitted"?" · ✓ 已自动存入待审台账":dep.status==="existing"?" · ✓ 后台已有":dep.status==="failed"?" · 自动保存失败，可批量重试":"";return '<article class="wr-detail-source"><b>'+(index+1)+'. '+esc(row.title)+'</b><div class="wr-meta"><span class="wr-pill">权威度 '+esc(row.authorityLevel||"D")+'</span> '+esc(row.publisher||"来源机构待识别")+' '+esc(row.publishedAt||"")+esc(depText)+'</div><p>'+esc(row.snippet||"暂无摘要")+'</p><a href="'+esc(row.url)+'" target="_blank" rel="noopener">查看原网页 ↗</a></article>';}).join(""):'<div class="wr-batch-empty">'+(viewOutput?'该任务暂未返回真实候选，将保留材料缺口。':taskStatus(viewIndex).text+'，返回后会在这里显示标题、摘要和原网页。')+'</div>';
      const liveLedger='<div class="wr-live-ledger"><section class="wr-ledger-pane"><div class="wr-pane-title">① 全部 '+total+' 个数据检索任务（按核心度排序，点击行查看）</div><div class="wr-ledger-scroll"><table class="wr-ledger-table"><thead><tr><th>#</th><th>章节 / 小节</th><th>为什么查、查什么</th><th>任务状态</th></tr></thead><tbody>'+ledgerRows+'</tbody></table></div></section><section class="wr-detail-pane"><div class="wr-pane-title">② 当前数据需求的具体内容（'+viewRows.length+' 条候选）</div><div class="wr-detail-body"><b>'+esc((viewTarget.chapter||"")+'｜'+(viewTarget.section||""))+'</b><div class="wr-detail-query"><b>核心度：</b> '+esc(batchDecisionLabel(viewTarget))+'<br><b>判断理由：</b> '+esc((viewTarget.decisionReasons||[]).join("；")||"用于补齐本节公开依据")+'<br><b>实际检索词：</b> '+esc(batchSearchQuery(viewTarget))+'<br><b>需要查找：</b> '+esc(viewTarget.requirement||viewTarget.titles&&viewTarget.titles.join("；")||"公开依据")+'<br><b>关联逻辑项：</b> '+esc((viewTarget.sourceNos||[]).join("、")||"—")+'</div>'+detailSources+'</div></section></div>';
      const selectedIds=new Set(job.selectedEvidenceIds||[]),resultHtml=complete?'<details class="wr-batch-group" open><summary><b>③ 集中审核并采用检索依据</b><span>'+allRows.length+' 条候选</span></summary>'+job.targets.map((target,targetIndex)=>{const output=job.outputs[targetIndex]||{target,results:[]},rows=output.results||[];return '<details class="wr-batch-group" '+(rows.length?'open':'')+'><summary><b>'+esc(target.chapter+'｜'+target.section)+'</b><span>'+(rows.length?rows.length+'条候选':'暂无结果')+'</span></summary><div class="wr-batch-need">检索需求：'+esc(target.requirement||target.titles.join("；")||"本节公开依据")+'</div>'+(rows.length?rows.map(row=>'<label class="wr-result wr-batch-result"><input type="checkbox" class="wr-batch-check" data-evidence-id="'+esc(row.evidenceId)+'" data-target-index="'+targetIndex+'" data-authority="'+esc(row.authorityLevel||"D")+'" '+(selectedIds.has(row.evidenceId)?'checked':'')+'><span><b>'+esc(row.title)+'</b><span class="wr-meta"><i class="wr-pill">权威度 '+esc(row.authorityLevel||"D")+'</i> '+esc(row.publisher||"")+' '+esc(row.publishedAt||"")+'</span><span>'+esc(row.snippet||"暂无摘要")+'</span><a href="'+esc(row.url)+'" target="_blank" rel="noopener">打开原网页</a></span></label>').join(""):'<div class="wr-batch-empty">本节未检索到真实候选，将保留缺口标记，不会编造来源。</div>')+'</details>';}).join("")+'</details>':'';
      const depositRows=highValueEntries(job,["A","B"]),autoA=allRows.filter(row=>/^A$/.test(row.authorityLevel||row.authority_level||"")&&/^(submitted|existing)$/.test(row.knowledgeDeposit&&row.knowledgeDeposit.status||"")).length;
      overlay.innerHTML='<section class="wr-modal wr-batch-modal"><div class="wr-head"><div><h3>生成前 · 批量联网补齐</h3><div class="wr-meta">任务与弹窗已分离；左侧查看“查了什么”，右侧查看实际检索词、网页摘要和原始链接。</div></div><button class="wr-close">×</button></div><div class="wr-batch-progress"><b>'+(complete?'全部检索完成':paused?'已暂停，当前请求收尾后停止':'正在并行检索公开依据…')+'</b><span>'+job.done+' / '+total+' 个小节任务</span><div><i style="width:'+pct+'%"></i></div></div><div class="wr-batch-summary"><b>'+(complete?'检索完成：':'实时统计：')+'</b>已完成 '+job.done+' / '+total+' 个小节任务；全部已完成任务累计返回 '+allRows.length+' 条网页候选；当前选中小节为 '+viewRows.length+' 条。A级官方来源已自动沉淀 '+autoA+' 条；A/B级高价值来源（按网址去重）共 '+depositRows.length+' 条。'+(complete?'请集中审核后采用；沉淀内容先进入后台待审台账，管理员发布后才进入RAG。':'每个小节分别检索，点击左侧任一行查看对应内容。')+'</div>'+liveLedger+'<div class="wr-batch-results">'+resultHtml+'</div><div class="wr-batch-footer">'+(!complete?'<button class="btn sm ghost wr-batch-toggle">'+(paused?'▶ 继续检索':'⏸ 暂停检索')+'</button>':'')+'<button class="btn sm ghost wr-batch-deposit" '+(depositRows.length?'':'disabled')+'>💾 保存已检索高价值来源（A/B）</button>'+(complete?'<button class="btn sm ghost wr-batch-official">勾选 A/B 级来源</button><button class="btn sm ghost wr-batch-all">全选</button><button class="btn sm ghost wr-batch-none">清空</button><span class="wr-batch-selected">已选 '+selectedIds.size+' 条</span><button class="btn sm wr-batch-approve" '+(selectedIds.size?'':'disabled')+'>采用所选依据</button><button class="btn sm ghost wr-batch-knowledge" '+(selectedIds.size?'':'disabled')+'>采用并提交知识库审核</button>':'<span class="wr-batch-selected">关闭窗口后仍可继续其他操作</span>')+(job.runtime&&job.runtime.continueAfter&&!job.continued?'<button class="btn sm wr-batch-continue">后台继续并进入下一步 →</button>':'')+'<button class="btn sm ghost wr-batch-close">关闭窗口'+(!paused&&!complete?'（后台继续）':'')+'</button></div></section>';
      const failed=outputs.filter(batchFailure).length;
      if(complete){overlay.querySelector('.wr-batch-progress b').textContent=failed?'检索结束，'+failed+' 个任务失败':allRows.length?'检索完成，请核对候选':'检索结束，未找到候选';overlay.querySelector('.wr-batch-summary b').textContent=failed?'检索存在失败：':'检索结果：';}
      if(batchFailure(viewOutput)){const warning=document.createElement('p');warning.className='wr-batch-empty';warning.textContent='失败原因：'+batchFailure(viewOutput);overlay.querySelector('.wr-detail-body').append(warning);}
      checklistButton(overlay);
      if(complete&&failed){const retry=document.createElement('button');retry.className='btn sm ghost';retry.textContent='重试失败任务';retry.onclick=()=>{if(stopChangedBatch(job)){retry.textContent="轮次已切换，请回原轮次继续";return;}job.outputs=job.outputs.map(x=>batchFailure(x)?null:x);job.done=job.outputs.filter(Boolean).length;job.nextIndex=0;job.status='running';notifyBatch(job);startBatchJob(job);};overlay.querySelector('.wr-batch-footer').prepend(retry);}
      overlay.querySelector(".wr-close").onclick=close;overlay.querySelector(".wr-batch-close").onclick=close;overlay.onclick=event=>{if(event.target===overlay)close();};
      overlay.querySelectorAll(".wr-ledger-row").forEach(row=>row.onclick=()=>{job.viewIndex=Number(row.dataset.index)||0;render();});
      const toggle=overlay.querySelector(".wr-batch-toggle");if(toggle)toggle.onclick=()=>{if(stopChangedBatch(job)){toggle.disabled=true;toggle.textContent='已切换研究，请回到原轮次后继续';return;}if(job.status==="paused")resumeBatchSearch();else pauseBatchSearch();};
      const depositButton=overlay.querySelector(".wr-batch-deposit");if(depositButton)depositButton.onclick=async()=>{depositButton.disabled=true;depositButton.textContent="正在保存A/B级来源…";try{const result=await depositHighValue(job,["A","B"],{fetchFullText:false,concurrency:4});alert("高价值来源沉淀完成：新提交 "+result.submitted+" 条，审核链路已有 "+result.existing+" 条（待审核 "+result.pending+" 条、已审核 "+result.approved+" 条），失败 "+result.failed+" 条。\n\n现在可在后台‘RAG知识库 → 联网知识沉淀队列’查看每条资料跑到哪一步；只有显示‘已进入RAG’的资料才参与检索。");render();}catch(error){depositButton.disabled=false;depositButton.textContent="保存失败，请重试";}};
      const continueButton=overlay.querySelector(".wr-batch-continue");if(continueButton)continueButton.onclick=()=>{continueFromBatch(job,{background:!complete,done:job.done,total});close();};
      if(complete){const selected=()=>[...overlay.querySelectorAll(".wr-batch-check:checked")],update=()=>{job.selectedEvidenceIds=selected().map(input=>input.dataset.evidenceId);overlay.querySelector(".wr-batch-selected").textContent="已选 "+job.selectedEvidenceIds.length+" 条";overlay.querySelector(".wr-batch-approve").disabled=!job.selectedEvidenceIds.length;overlay.querySelector(".wr-batch-knowledge").disabled=!job.selectedEvidenceIds.length;};
        overlay.querySelector(".wr-batch-results").onchange=update;overlay.querySelector(".wr-batch-official").onclick=()=>{overlay.querySelectorAll(".wr-batch-check").forEach(input=>input.checked=/^[AB]$/.test(input.dataset.authority));update();};overlay.querySelector(".wr-batch-all").onclick=()=>{overlay.querySelectorAll(".wr-batch-check").forEach(input=>input.checked=true);update();};overlay.querySelector(".wr-batch-none").onclick=()=>{overlay.querySelectorAll(".wr-batch-check").forEach(input=>input.checked=false);update();};
        const applyChosen=async(event,submitToKnowledge)=>{const chosen=selected(),button=event.currentTarget;button.disabled=true;button.textContent=submitToKnowledge?"正在采用并提交审核…":"正在批量采用…";try{const results=await runLimited(chosen,4,async input=>{const targetIndex=Number(input.dataset.targetIndex),target=job.targets[targetIndex],row=(job.outputs[targetIndex]&&job.outputs[targetIndex].results||[]).find(x=>(x.evidenceId||x.id)===input.dataset.evidenceId);await setStatus(input.dataset.evidenceId,"approved",target.logicIds,{skipReload:true,context:job.context});if(submitToKnowledge&&row){try{const data=await submitKnowledgeReview(row,target,{context:job.context});return {adopted:true,submitted:true,existing:!!data.existing};}catch(error){return {adopted:true,submitted:false,knowledgeError:error.message||String(error)};}}return {adopted:true,submitted:false};});assertContext(job.context);await loadEvidence(true);assertContext(job.context);if(job.runtime&&job.runtime.onAdopt)job.runtime.onAdopt();const adopted=results.filter(x=>x&&x.adopted).length,submitted=results.filter(x=>x&&x.submitted).length,adoptFailed=results.filter(x=>x&&x.error).length,knowledgeFailed=results.filter(x=>x&&x.knowledgeError).length;if(job.runtime&&job.runtime.continueAfter)continueFromBatch(job,{adopted,background:false});if(submitToKnowledge)alert("已采用 "+adopted+" 条依据，其中 "+submitted+" 条已进入知识库审核链路"+(knowledgeFailed?"；"+knowledgeFailed+" 条知识库提交失败，可稍后重试":"")+(adoptFailed?"；"+adoptFailed+" 条依据采用失败":"")+"。管理员发布后才进入正式RAG知识库。");close();}catch(error){button.disabled=false;button.textContent=submitToKnowledge?"提交失败，请重试":"采用失败，请重试";}};
        overlay.querySelector(".wr-batch-approve").onclick=event=>applyChosen(event,false);overlay.querySelector(".wr-batch-knowledge").onclick=event=>applyChosen(event,true);
      }
    };
    state.batchRender=render;render();return job;
  }
  function batchSearchGaps(items,options){
    options=options||{};const targets=buildBatchTargets(items);if(!targets.length){if(options.onAdopt)options.onAdopt();if(options.continueAfter&&options.onContinue)options.onContinue({adopted:0,noGaps:true});return {targets:[],outputs:[]};}
    let job=restoreBatchJob(),signature=batchSignature(targets);const indicatorBatch=!!options.indicatorBatch;
    if(job?.status==='running'&&(!!job.indicatorBatch!==indicatorBatch||indicatorBatch&&job.signature!==signature))throw new Error('已有联网查询正在运行，请先查看或暂停该任务');
    if(!job||!batchIsCurrent(job)||!!job.indicatorBatch!==indicatorBatch||job.signature!==signature){job={id:"wrb-"+Date.now(),projectId:projectContext().projectId,context:captureContext(indicatorBatch?{projectName:'',location:'',businessScenario:'',username:typeof getUser==='function'?getUser():null}:{}),status:"running",targets,outputs:new Array(targets.length),nextIndex:0,done:0,continued:false,indicatorBatch,signature,concurrency:Math.max(1,Math.min(Number(options.concurrency)||2,2)),maxResults:Math.max(1,Math.min(Number(options.maxResults)||5,8)),startedAt:Date.now(),updatedAt:Date.now(),runtime:{},runPromise:null};state.batchJob=job;persistBatchJob(job);}
    job.maxResults=Math.max(1,Math.min(Number(options.maxResults)||job.maxResults||5,8));job.runtime=Object.assign(job.runtime||{},options);if(job.status==="running")startBatchJob(job);if(options.openReview!==false)openBatchReview(job);return job;
  }
  function registerAgentTools(){
    if(!global.AgentCore||global.AgentCore._tools&&global.AgentCore._tools.search_affordable_housing_web)return;
    global.AgentCore.registerTool("search_affordable_housing_web",{risk:"external",toolset:"knowledge",timeoutMs:60000,schema:{type:"function",function:{name:"search_affordable_housing_web",description:"仅在精确数据需求允许联网时执行一次低预算检索；返回真实候选及质量评分，候选未经人工采用不能视为正式依据。",parameters:{type:"object",properties:{chapter:{type:"string"},section:{type:"string"},query:{type:"string"},requirementSchema:{type:"object"}},required:["query"]}}},label:a=>"🌐 精确检索："+String(a.query||"").slice(0,28),run:async a=>JSON.stringify(await searchSection(Object.assign({},a,{review:false,maxQueries:1,maxResults:5})))});
    global.AgentCore.registerTool("list_web_evidence",{toolset:"knowledge",schema:{type:"function",function:{name:"list_web_evidence",description:"列出当前项目已经人工采用的联网证据及其权威度、网址和对应章节。",parameters:{type:"object",properties:{chapter:{type:"string"},section:{type:"string"}}}}},run:async a=>{await loadEvidence();return JSON.stringify(sectionRows(a.chapter,a.section));}});
  }
  global.WebResearch={api,loadEvidence,loadFieldEvidence,materialContext,contextForSection,searchSection,searchFromButton,openRequirementRefinement,batchSearchGaps,buildBatchTargets,batchSearchQuery,batchDecisionLabel,batchStatus,pauseBatchSearch,resumeBatchSearch,setStatus,classifyWebEvidence,knowledgeContributionItem,highValueEntries,depositHighValue,savedEvidenceArchive,openSavedEvidence,fieldEvidence,state,registerAgentTools,restoreBatchJob,reviewIndicator,openIndicatorBatch:()=>{const job=restoreBatchJob();if(job?.indicatorBatch)return openIndicatorBatch(job);}};
  function boot(){registerAgentTools();loadEvidence().catch(()=>{});restoreBatchJob();}
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
})(window);
