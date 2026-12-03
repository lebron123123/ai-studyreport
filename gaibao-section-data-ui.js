/* Fixed housing-conversion standard for the currently open research or formal project. */
(function (root) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  const labels = {confirmed:'已确认', candidate:'待核对', lead:'仅作线索', conflict:'有差异', missing:'待补', not_applicable:'已确认不适用', unknown:'数据库未核对', supporting:'需核对配套资料'};
  const autoLabel = '✅ AI 自动确认';
  const automaticallyConfirmed = field => field.status==='confirmed' && field.confirmationMethod==='automatic';
  function matchesState(field,state) {
    if (state==='auto_confirmed') return automaticallyConfirmed(field);
    if (state==='previously_confirmed') return field.status==='confirmed' && !automaticallyConfirmed(field);
    return !state || field.status===state;
  }
  function reviewDetails(review) {
    if (!Number.isFinite(review?.score)) return '';
    const reasons = Array.isArray(review.reasons) ? review.reasons.filter(Boolean) : [];
    return '<small class="gsdata-confidence">证据评分 '+esc(review.score)+' / 100'+(reasons.length?' · '+esc(reasons.join('；')):'')+'</small>';
  }
  function recordLabel(row) {
    if (row.conflict) return '同一口径有不同取值';
    if (row.unitPending) return '单位尚待核对';
    if (row.reviewed) return row.kind==='web'?'网页指标已确认':'已核对入库';
    if (row.corroborated) return '与已确认记录一致';
    if (automaticallyConfirmed(row)) return 'AI 自动确认';
    if (row.status==='candidate' && row.review?.decision==='lead') return '仅作线索';
    return labels[row.status] || row.status;
  }
  function uploadMatchNote(field) {
    if (!['candidate','lead'].includes(field?.status)) return '';
    const label=field?.uploadMatch==='cell'?'已定位原表单元格':field?.uploadMatch==='excerpt'?'已定位上传摘录':'';
    return label?'<small class="gsdata-confidence">'+label+'，待核对口径或版本。</small>':'';
  }
  function assessmentLabel(assessment) {
    if(assessment.confirmationMethod==='report_scope')return '按本轮报告的分析范围排除';
    if(assessment.confirmationMethod==='source_scope')return 'AI 从材料定位到需要核对的内容';
    return assessment.applicable?'AI 自动判定适用':'AI 自动判定不适用';
  }
  const sourceFilters = [['','全部方式'],['web','可 AI 联网查询'],['knowledge','可查知识库'],['upload','需项目资料'],['survey','需调查或授权'],['calculation','需测算或判断']];
  const sourceHelp = '标签表示可以从哪里找。知识库需已收录相关原件，挂牌信息仅供调查参考。找到后还要核对出处、日期和口径。';
  const listViews = {all:'全部指标', missing:'缺失指标', found:'找到的指标'};
  let spreadsheetLoad;
  function loadSpreadsheet() {
    if (root.XLSX) return Promise.resolve(root.XLSX);
    return spreadsheetLoad ||= new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='xlsx.full.min.js';
      function failed() {script.remove();reject(new Error('Excel 导出组件加载失败，请重试或使用打印版。'));}
      script.onload=()=>root.XLSX?resolve(root.XLSX):failed();
      script.onerror=failed;document.head.append(script);
    }).catch(error=>{spreadsheetLoad=null;throw error;});
  }
  function printIndicatorTable({projectName,scopeLabel,asOf,rows}) {
    const preview=root.open('','_blank');
    if (!preview) throw new Error('浏览器拦截了打印版，请允许本站打开新窗口后重试。');
    preview.opener=null;
    const line=(value)=>esc(Array.isArray(value)?value.join('\n'):value);
    const headers=['指标','业务类别','核查结果','使用小节','取值','出处','补齐方式或说明'];
    const body=rows.map(row=>`<tr><th scope="row">${line(row.name)}<small>${line([row.fieldKey,row.unit].filter(Boolean))}</small></th><td>${line([row.category,row.table].filter(Boolean))}</td><td>${line([row.status,row.requirement].filter(Boolean))}</td><td>${line(row.sections)}</td><td>${line(row.value)}</td><td>${line(row.source)}</td><td>${line(row.nextStep)}</td></tr>`).join('');
    const doc=preview.document;
    doc.open();
    doc.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(projectName)} · 指标核查表</title><style>
      @page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:24px auto;padding:0 18px;max-width:1280px;color:#172e40;font:14px/1.45 "Microsoft YaHei",system-ui,sans-serif}header{border-bottom:2px solid #286586;margin:0 0 16px;padding:0 0 12px}h1{font-size:22px;margin:0 0 5px}p{margin:5px 0}button{padding:8px 15px;background:#1d5278;color:white;border:0;border-radius:5px;cursor:pointer}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group;background:#e6f0f5}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #c9d9e2;padding:6px;white-space:pre-line;overflow-wrap:anywhere}tbody tr{break-inside:avoid}tbody tr:nth-child(even){background:#f2f7fa}small{display:block;margin-top:2px;color:#395b70} @media print{body{margin:0;padding:0;font-size:9pt;print-color-adjust:exact}h1{font-size:15pt}[data-print]{display:none}}
      </style></head><body><header><h1>${esc(projectName)} · 指标核查表</h1><p>${esc(scopeLabel)} · ${rows.length} 项</p><p>数据核查时间 ${esc(asOf)}</p><button type="button" data-print>打印 / 保存 PDF</button></header><table><colgroup>${[14,10,10,12,14,23,17].map(width=>`<col style="width:${width}%">`).join('')}</colgroup><thead><tr>${headers.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></body></html>`);
    doc.close();doc.querySelector('[data-print]').onclick=()=>preview.print();
  }
  let saved, pending, generation = 0, cache, catalog, dialog, dialogIdentity, changes, refreshDialog, selectDialog, updateStage;
  let mounted, scheduled, background, knowledge, updateKnowledge;
  const stages={materials:'材料上传与识别',search:'联网与知识库查找',review:'人工核对',finance:'财务测算采用',generation:'报告生成'};
  let workflow;

  function applicable() {
    if (typeof appMode !== 'undefined' && appMode === 'aireport' && typeof aiReportExtracted !== 'undefined' && aiReportExtracted?.calcType)
      return aiReportExtracted.calcType === 'gaibao' && airBusinessScenario() === 'housing_conversion';
    return typeof rlProjectType === 'function' && rlProjectType() === 'gaibao' && rlBusinessScenario() === 'housing_conversion';
  }
  function sourceRoutes(policy) {
    const routes = [];
    const kinds = policy?.sources || [];
    if (policy?.webLeadAllowed) routes.push(['web','AI 可查挂牌线索','查公开挂牌报价，可作调查线索。需核对户型、面积、报价日期、费用口径及原网址。']);
    else if (kinds.includes('public')) {
      const primary = policy.primarySource === 'public';
      routes.push(['web',primary?'可 AI 联网查询':'AI 可查公开依据',primary?'查官方原文或有公开授权的数据，核对适用范围、日期和口径。':'查公开依据辅助判断，并按本字段要求补齐项目资料、调查或计算。']);
      routes.push(['knowledge','可查知识库','到有权访问的知识库查已收录的政策、统计或其他公开原件，核对其出处和版本。']);
    }
    if (kinds.includes('project')) routes.push(['upload','需项目资料','从本项目上传的原件或业务确认记录取数，核对项目、房源、文件位置和版本。']);
    if (kinds.includes('survey')) routes.push(['survey','需调查或授权','从现场调查、真实报价、专业检测或授权数据取数，核对样本、日期和口径。']);
    if (kinds.includes('computed')) routes.push(['calculation','需测算或判断','用已确认的输入按固定公式或业务规则形成结果，保留计算依据。']);
    return routes;
  }
  function identity() {
    const researchActive=!!root.ResearchUI?.active();
    const token = researchActive ? root.ResearchUI.capture('export') : null;
    const username=typeof getUser === 'function' ? getUser() : null;
    const scope = {userId:token?.userId ?? null, projectId:typeof currentProjectId === 'undefined' ? null : currentProjectId,
      researchId:token?.researchId ?? null, runId:token?.runId ?? null, epoch:token?.epoch ?? null};
    const legacy=!researchActive && !!scope.projectId && !!username;
    const key = JSON.stringify([scope, researchActive, username, root.GaibaoSectionDataStandard.version]);
    return {token, scope, key, legacy, username};
  }
  function sameIdentity(a) {
    try {return applicable() && identity().key === a.key && (!a.token || root.ResearchUI.accepts(a.token));}
    catch {return false;}
  }
  const metadataText = value => typeof value==='string' ? value.trim() : '';
  const metadataRegions = value => [...new Set((Array.isArray(value)?value:[value]).map(metadataText).filter(Boolean))].sort();
  function sourceInputs(who=identity()) {
    const materials = [...(typeof kbEntries === 'undefined' ? [] : kbEntries.filter(m => m?.sourceType === 'project_upload')),
      ...(root.GaibaoSectionDataSources?.webMaterials?.(who.scope) || [])];
    const finance = typeof reportFinancialContext === 'function' ? reportFinancialContext() : {};
    const keys = materials.map(m => [m.content,m.title,m.fileName,m.contentHash,JSON.stringify(m.materialRef),JSON.stringify(m.scope),m.id,m.userId,m.projectId,m.researchId,m.runId,m.epoch,m.sourceType,m.url,m.originalCharacters,m.truncated,JSON.stringify(m.readCoverage),m.fieldCode,JSON.stringify(m.indicatorFact),JSON.stringify(m.allowedFieldCodes),JSON.stringify(m.webArchive)]);
    const decisions=root.GaibaoSectionDataUse?.conditionDecisions?.() || {};
    const reportMethodPlan=who.token?root.GaibaoSectionDataUse?.reportMethodPlan?.() || null:null;
    // Research has its own draft realm. Legacy metadata only comes from the authorized project response.
    const draft=who.token && root.ResearchUI.accepts(who.token) && typeof project !== 'undefined' ? project : null;
    const regions=draft ? metadataRegions(root.GaibaoSectionDataSources?.confirmedProjectRegions?.(draft)) : [];
    const mapSites=Array.isArray(draft?.analysisSites) ? draft.analysisSites : [];
    return {materials,finance,keys,decisions,reportMethodPlan,mapSites,mapKey:JSON.stringify(mapSites),
      financialKey:[JSON.stringify(finance),JSON.stringify(decisions),JSON.stringify(reportMethodPlan)],
      projectKey:[metadataText(draft?.name),...regions]};
  }
  const sameRow = (a,b) => a.length === b.length && a.every((value,i) => value === b[i]);
  function sameInputs(a,b) {
    return a.keys.length === b.keys.length && a.keys.every((row,i) => sameRow(row,b.keys[i]))
      && sameRow(a.financialKey,b.financialKey) && a.mapKey===b.mapKey && sameRow(a.projectKey,b.projectKey);
  }
  function context() {
    return saved && sameIdentity(saved.who) && sameInputs(saved.inputs,sourceInputs()) ? saved.value : null;
  }
  function publicSearchPlan(ctx,{model,marketPriority=false}={}) {
    const standard=root.GaibaoSectionDataStandard;
    return ctx?.databaseStatus==='loaded' && root.GaibaoSectionDataSources?.batchPlan?.(
      ctx,standard,model || root.GaibaoSectionDataReadiness.build(standard,ctx),ctx.region?.[0]||'',{marketPriority,mapSites:ctx.mapSites}
    );
  }
  function loadKnowledge(ctx,{refresh=false}={}) {
    const who=identity(), scope=ctx?.scope, service=root.GaibaoSectionDataKnowledge;
    if (!service || !scope || ctx.databaseStatus!=='loaded' || context()!==ctx) return;
    const key=JSON.stringify(scope);
    if (knowledge?.key===key && (knowledge.pending || (!refresh && !knowledge.result?.outcomes?.some(row=>row.status==='stale')))) return;
    const requirements=ctx.catalog.fields.filter(field=>root.GaibaoSectionDataStandard.sourcePolicy(field.code)?.sources.includes('public'));
    const entry={key,pending:true,result:null};
    knowledge=entry;
    const currentScope=()=>sameIdentity(who) ? scope:null;
    void Promise.resolve().then(()=>service.query({requirements,scope,currentScope,headers:authHeaders(),
      sources:scope.legacy || scope.formalProjectId ? ['company_knowledge']:undefined})).then(result=>{
      entry.result=result;
    }).catch(()=>{
      entry.result={candidates:[],outcomes:[],failed:true};
    }).finally(()=>{
      entry.pending=false;
      if (knowledge===entry && sameIdentity(who) && entry.key===JSON.stringify(context()?.scope)) updateKnowledge?.();
    });
  }
  function schedule({force=false}={}) {
    if (!applicable()) return;
    const who=identity();
    if (!who.token && !who.legacy) return;
    if (scheduled?.who.key===who.key) {scheduled.force ||= force;return scheduled.promise;}
    const task={who,force};
    scheduled=task;
    task.promise=Promise.resolve().then(async ()=>{
      if (scheduled!==task) return;
      scheduled=null;
      if (!sameIdentity(who)) return;
      background=task;
      try {
        const ctx=await prepare({refresh:task.force});
        if (background!==task || context()!==ctx) return;
        loadKnowledge(ctx,{refresh:task.force});
        if (!dialog?.open && typeof airApplyDocMaterialStatuses==='function') airApplyDocMaterialStatuses();
      } catch (error) {
        if (background===task && sameIdentity(who)) {
          workflow={key:who.key,stage:'review',status:'failed',message:String(error.message).slice(0,400)};
          updateStage?.();
        }
      }
    });
    return task.promise;
  }
  function mount() {
    if (!applicable()) {mounted=null;return;}
    const who=identity();
    if (!who.token && !who.legacy) {mounted=null;return;}
    const inputs=sourceInputs(who);
    if (mounted?.key===who.key && sameInputs(mounted.inputs,inputs)) return;
    const newContext=mounted?.key!==who.key;
    mounted={key:who.key,inputs};
    return schedule({force:newContext});
  }
  function leave() { mounted=null; }
  function invalidate() {++generation; saved = null; pending = null;}
  function matchesScope(eventScope,target) {
    if (!eventScope) return true;
    const keys = eventScope.researchId ? ['userId','researchId','runId','epoch'] : ['projectId','researchId','runId','epoch'];
    return !!target && keys.every(key=>eventScope[key]===undefined || eventScope[key]===target[key]);
  }
  function notify({stage,status='completed',message='',scope,refresh=true}={}) {
    if(!applicable() || !matchesScope(scope,identity().scope))return false;
    if(stage && stages[stage])workflow={key:identity().key,stage,status,message:String(message).slice(0,400)};
    updateStage?.();
    if(refresh)refreshDialog?.({refresh:false});
    if (refresh || (status==='updated' && ['materials','finance'].includes(stage))) void schedule({force:identity().legacy});
    return true;
  }
  function fieldsChanged(scope) {
    if(!scope || !matchesScope(scope,identity().scope))return;
    const target=pending?.who.scope || saved?.who.scope;
    if (!target || matchesScope(scope,target)) {invalidate();refreshDialog?.();void schedule({force:true});}
    if(scope.researchId)changes?.postMessage({researchId:scope.researchId,runId:scope.runId,epoch:scope.epoch});
  }
  if (typeof BroadcastChannel === 'function' && typeof document !== 'undefined') {
    changes = new BroadcastChannel('gaibao-section-fields');
    changes.onmessage = ({data}) => {
      const target = pending?.who.scope || saved?.who.scope;
      if (target && data?.researchId === target.researchId && data?.runId === target.runId && matchesScope(data,target)) {
        invalidate();
        refreshDialog?.();
        void schedule({force:true});
      }
    };
  }
  async function read(query,endpoint='feasibilityfields') {
    const response = await fetch('/api/'+endpoint+'?' + new URLSearchParams(query), {headers:authHeaders(),cache:'no-store',signal:AbortSignal.timeout(30000)});
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      const error = new Error(data.error || '项目数据库暂时无法读取，请检查本机服务。');
      error.status = response.status; throw error;
    }
    return data;
  }
  function checkResponseScope(data,scope) {
    if (data.userId !== undefined && data.userId !== scope.userId) {
      const error=new Error('字段库所属账号与当前研究不一致，本次未采用。');error.status=403;throw error;
    }
    if (data.researchId !== scope.researchId || data.runId !== scope.runId || data.epoch !== scope.epoch) {
      const error=new Error('研究轮次已更新，请重新打开后核对。');
      error.status=409;throw error;
    }
    if ('formalProjectId' in scope && (data.formalProjectId ?? null) !== scope.formalProjectId)
      throw new Error('字段库所属项目与当前研究不一致，本次未采用。');
  }
  function verifiedScope(authority,who) {
    const scope=who.scope;
    if (authority.userId!==scope.userId || authority.study?.researchId!==scope.researchId ||
        authority.run?.researchId!==scope.researchId || authority.run?.runId!==scope.runId || authority.run?.epoch!==scope.epoch) {
      const error=new Error('研究身份已变化，未采用旧任务数据。');error.status=409;throw error;
    }
    if (!Object.hasOwn(authority.study,'formalProjectId')) throw new Error('研究关联项目身份未读完整，请重新读取。');
    if (!['manager','editor','viewer'].includes(authority.study.role)) {
      const error=new Error('当前研究读取权限未确认，请重新打开。');error.status=403;throw error;
    }
    const formalProjectId=authority.study.formalProjectId;
    if (formalProjectId!==null && (typeof formalProjectId!=='string' || !formalProjectId.trim()))
      throw new Error('研究关联项目身份无效，请重新读取。');
    return {...scope,projectId:formalProjectId,formalProjectId};
  }
  function verifiedLegacyScope(data,who,{versionOnly=false,userId=data.userId}={}) {
    if (data.legacy!==true || data.projectId!==who.scope.projectId || data.username!==who.username ||
        !Number.isSafeInteger(data.userId) || data.userId<1 || data.userId!==userId ||
        typeof data.version!=='string' || !data.version ||
        (!versionOnly && (!Number.isSafeInteger(data.legacyEpoch) || data.legacyEpoch<0))) {
      const error=new Error('项目或账号已变化，未采用历史资料。');error.status=409;throw error;
    }
    return {legacy:true,userId:data.userId,projectId:data.projectId,formalProjectId:data.projectId,legacyEpoch:data.legacyEpoch};
  }
  async function prepare({refresh = false} = {}) {
    if (!applicable()) return null;
    const who = identity();
    const loadArchive=who.token && root.WebResearch?.loadFieldEvidence;
    let archiveUnavailable=false;
    if (loadArchive) {
      try {await loadArchive({force:refresh});} catch {archiveUnavailable=true;}
      if (!sameIdentity(who)) throw new Error('项目或研究轮次已切换，请重新核对。');
    }
    const inputs = sourceInputs(who), old = saved;
    if (pending && sameIdentity(pending.who) && sameInputs(pending.inputs,inputs)) return pending.promise;
    if (!refresh && context()) return saved.value;
    const round = ++generation;
    saved = null;
    const live = () => {
      if (generation !== round || !sameIdentity(who) || !sameInputs(inputs,sourceInputs())) throw new Error('项目、材料或测算版本已变化，请重新核对。');
    };
    const promise = (async () => {
      const standard = root.GaibaoSectionDataStandard;
      let scope=who.scope;
      let database = null, legacy = null, financeEvidence = null, databaseStatus = who.token || who.legacy ? 'loaded' : 'no_round';
      let financeUnavailable=false;
      let databaseMessage = '打开项目或研究轮次后可核对项目材料和数据库。';
      if (!cache) cache = root.GaibaoSectionDataEvidence.createCache();
      if (who.token) {
        try {
          if (!refresh && old?.who.key === who.key && old.value.databaseStatus === 'loaded') {database = old.database;scope=old.value.scope;}
          else {
            const authority=await read({action:'authority',researchId:who.scope.researchId,runId:who.scope.runId},'research');live();
            scope=verifiedScope(authority,who);
            const args = {researchId:who.scope.researchId,runId:who.scope.runId,limit:'4000'};
            const first = await read(args); live();
            checkResponseScope(first,scope);
            catalog = first.catalog;
            let data = first;
            const values = [...data.values];
            while (data.hasMore) {
              const expected = data.page + 1;
              data = await read({...args,page:String(expected),includeCatalog:'0'}); live();
              checkResponseScope(data,scope);
              if (data.page !== expected || data.version !== first.version)
                throw new Error('读取期间库表已变化，请重新读取完整记录。');
              values.push(...data.values);
            }
            database = {...first,values,hasMore:false};
          }
          databaseMessage = '已读取当前轮次项目数据库 · 版本 ' + database.version;
        } catch (error) {
          live();
          if ([401,403,404,409].includes(error.status)) throw error;
          databaseStatus = 'unavailable';
          databaseMessage = error.message + ' 库内数据尚未核对。';
        }
      }
      const snapshot=inputs.finance?.snapshot;
      if (who.token && databaseStatus==='loaded' && snapshot?.calcType==='gaibao' && typeof snapshot.id==='string' &&
          Number.isSafeInteger(snapshot.version) && snapshot.version>0 && typeof snapshot.confirmedBy==='string' && snapshot.confirmedBy.trim()) {
        try {
          financeEvidence=await read({view:'financeEvidence',researchId:scope.researchId,runId:scope.runId,epoch:scope.epoch,
            snapshotId:snapshot.id,snapshotVersion:snapshot.version});
          live();checkResponseScope(financeEvidence,scope);
        } catch (error) {
          live();
          if ([401,403,404,409].includes(error.status)) throw error;
          financeEvidence=null;financeUnavailable=true;
        }
      }
      if (who.legacy) {
        try {
          legacy=await read({view:'legacy',projectId:who.scope.projectId,includeCatalog:catalog?.version===standard.catalogVersion?'0':'1'});
          live();scope=verifiedLegacyScope(legacy,who);
          if (legacy.catalog) catalog=legacy.catalog;
          databaseMessage='已核对本项目保存的资料、地图点位、财务测算和联网记录。需要业务确认的取值保留出处。';
          if (legacy.coverageLimited) databaseMessage+=' 部分资料未能完整读取，尚未找到的字段仍待核对。';
          if (legacy.webAvailable===false) databaseMessage+=' 本次未能读取历史联网记录。';
          if (['mismatch','unavailable'].includes(legacy.financialDetailsStatus)) databaseMessage+=' 财务逐期明细尚未通过复核，保留原已确认汇总。';
        } catch (error) {
          live();
          if ([401,403,404,409].includes(error.status)) throw error;
          databaseStatus='unavailable';databaseMessage=error.message+' 旧项目资料尚未核对。';
        }
      }
      let currentCatalog=catalog;
      if (!currentCatalog || currentCatalog.version !== standard.catalogVersion) {
        try {currentCatalog=catalog=(await read({view:'catalog'})).catalog;} catch(error) {
          live(); if ([401,403,404].includes(error.status)) throw error;
          currentCatalog={version:standard.catalogVersion,fields:[]};
          databaseMessage+=' 字段目录也暂未读到，部分材料无法按字段核对。';
        }
        live();
      }
      if (currentCatalog?.version !== standard.catalogVersion) throw new Error('字段目录版本与本次取数标准不同，请更新页面。');
      if (archiveUnavailable) databaseMessage+=' 本次未能核对已保存的网页记录。';
      live();
      const currentDraft=databaseStatus==='loaded' && who.token && (who.scope.projectId==null || who.scope.projectId===scope.formalProjectId);
      const evidence = root.GaibaoSectionDataEvidence.collect({scope,standardVersion:standard.version,catalog:currentCatalog,
        materials:inputs.materials,finance:inputs.finance,database,financeEvidence,legacy,mapSites:currentDraft?inputs.mapSites:[]},currentCatalog.fields.length?cache:root.GaibaoSectionDataEvidence.createCache());
      if (evidence.databaseRead?.status==='rejected') {databaseStatus='unavailable';databaseMessage='数据库读取未完成；本次未判断字段是否缺失。';}
      if (evidence.materialCoverageLimited && !legacy?.coverageLimited) databaseMessage+=' 部分上传材料未能完整读取，未找到的指标仍待核对。';
      if (financeUnavailable || evidence.financialDetailsStatus==='unavailable') databaseMessage+=' 本轮已保存测算暂未核对完整，请确认测算已保存后重新读取。';
      if (evidence.financialDetailsStatus==='mismatch') databaseMessage+=' 已读取原先确认的财务汇总，逐期明细尚未通过复算。';
      const [projectName='',...region] = databaseStatus!=='loaded'?[]:who.legacy?[metadataText(legacy?.projectName),...metadataRegions(legacy?.region)]
        :who.token && (who.scope.projectId==null || who.scope.projectId===scope.formalProjectId)?inputs.projectKey:[];
      const value = {scope,standardVersion:standard.version,evidence,catalog:currentCatalog,databaseStatus,databaseMessage,conditionDecisions:inputs.decisions,reportMethodPlan:inputs.reportMethodPlan,projectName,region,mapSites:currentDraft?inputs.mapSites:[],
        canEdit:databaseStatus==='loaded' && !!database?.canEdit,
        projectCanEdit:databaseStatus==='loaded' && who.legacy && legacy?.projectCanEdit===true,
        canReviewWeb:databaseStatus==='loaded' && (who.legacy ? legacy?.canReviewWeb===true : !!database?.canEdit),
        webArchive:[...new Map([...inputs.materials,...(legacy?.materials||[])].filter(m=>m.webArchive).map(m=>[m.webArchive.id,m.webArchive])).values()],
        coverageLimited:archiveUnavailable || !!legacy?.coverageLimited || legacy?.webAvailable===false || evidence.materialCoverageLimited===true,
        financeCoverageLimited:financeUnavailable || ['mismatch','unavailable'].includes(evidence.financialDetailsStatus ?? legacy?.financialDetailsStatus),
        databaseVersion:databaseStatus==='loaded' ? database?.version ?? legacy?.version ?? null : null};
      saved = {who,inputs,value,database};
      return value;
    })();
    pending = {who,inputs,promise};
    try {return await promise;} finally {if (round === generation) pending = null;}
  }
  async function databaseContext({refresh=true}={}) {
    const value=await prepare({refresh});
    if(!value || context()!==value || value.databaseStatus!=='loaded' || !value.canEdit || !saved?.database)
      throw new Error('请先打开有编辑权限的研究轮次，并成功读取本轮数据库。');
    // The fields API omits userId; only the separately verified authority may supply it.
    return {context:value,database:JSON.parse(JSON.stringify({...saved.database,userId:value.scope.userId}))};
  }

  function open(options) {
    if (!applicable()) return;
    const {sectionId,stage,webReview}=typeof options==='string'?{sectionId:options}:options || {};
    if(stage && stages[stage] && workflow?.stage!==stage)workflow={key:identity().key,stage,status:'viewing',message:''};
    if (dialog?.open && sameIdentity(dialogIdentity)) {selectDialog?.({sectionId});if(webReview)dialog.querySelector('[data-web-review]').open=true;updateStage?.();return dialog.focus();}
    if (dialog?.open)dialog.close();
    const d = document.createElement('dialog'), standard = root.GaibaoSectionDataStandard;
    dialog = d; d.className = 'gsdata'; d.setAttribute('aria-labelledby','gsdata-title');
    d.innerHTML = '<header><div><small>AI可研 / 非居改保</small><h2 id="gsdata-title">项目指标清单</h2><p>随时看每个指标已有些什么、还缺些什么，以及各章各节要用哪些数据。</p></div><button data-close>关闭</button></header>'
      + '<div class="gsdata-meta"><span data-status role="status"></span><button data-upload hidden>补充材料</button><input hidden data-files type="file" multiple accept=".docx,.doc,.pdf,.xlsx,.xls,.csv,.txt,.md"><button data-refresh>重新读取</button></div><div class="gsdata-stage" data-review-result role="status" hidden></div><details data-unmapped hidden><summary></summary><ul></ul></details><p data-upload-result role="status" hidden></p>'
      + '<details class="gsdata-intake" data-review-actions hidden><summary></summary><p>点一组就能查看对应指标，优先处理当期必需项。待核对数量随证据更新。</p><div data-review-groups></div></details>'
      + '<div class="gsdata-stage" data-stage role="status"></div><details class="gsdata-conditions" data-conditions hidden><summary></summary><details class="gsdata-condition-item" data-method-plan hidden><summary>一次设置本轮采用的分析方法</summary><p>勾选本轮明确不做的方法。已找到资料、必需项和单独确认过的适用条件仍按当前记录处理。</p><div data-method-options></div><button type="button" data-save-method-plan>保存分析范围</button> <button type="button" data-reset-method-plan>恢复逐项判断</button><p data-method-message role="status"></p></details><div data-condition-list></div><p data-condition-message role="status"></p></details>'
      + '<div class="gsdata-meta" data-web-controls hidden><span data-web-count></span><button data-batch-start>批量查缺数据</button><button data-batch-progress hidden>查看查询进度</button><span data-batch-message role="status"></span></div>'
      + '<details class="gsdata-intake" data-web-review hidden><summary></summary><div class="gsdata-condition-item"><label>选择网页候选 <select data-web-pick aria-label="选择网页候选"></select></label><div data-web-form></div><p data-web-message role="status"></p></div></details>'
      + '<details class="gsdata-intake" data-knowledge hidden><summary>知识库取数</summary><div class="gsdata-condition-item"><p data-knowledge-status role="status"></p><ul data-knowledge-list></ul></div></details>'
      + '<details class="gsdata-intake" data-material-review hidden><summary></summary><ul></ul></details>'
      + '<div class="gsdata-tabs" data-tabs hidden><button data-tab="fields">全部指标</button><button data-tab="sections">按章节 / 小节</button></div><div data-summary hidden></div>'
      + '<section data-fields hidden><div class="gsdata-table-actions"><div data-list-views role="group" aria-label="指标范围">'+Object.entries(listViews).map(([key,label])=>'<button type="button" data-list-view="'+key+'">'+label+'</button>').join('')+'</div><div role="group" aria-label="导出当前筛选"><button type="button" data-export-xlsx>导出 Excel</button><button type="button" data-export-print>打印 / PDF</button></div></div><p data-export-status class="gsdata-source-help" role="status"></p><div class="gsdata-filters"><label>查指标或已存的值<input data-field-search type="search" placeholder="如：竞品月租金、建筑面积、政策"></label><label>使用章节<select data-chapter></select></label><label>所需程度<select data-requirement><option value="">全部</option><option value="required">小节必需</option><option value="optional">小节补充</option><option value="supplementary">专项补充</option></select></label><label>数据情况<select data-field-state></select></label><label>取数方式<select data-field-source aria-describedby="gsdata-source-help"></select></label></div><p class="gsdata-source-help" id="gsdata-source-help">'+sourceHelp+'</p><p data-active-review hidden><span></span> <button data-clear-review>取消任务筛选</button></p><p data-field-total role="status"></p><div class="gsdata-table-wrap"><table class="gsdata-table"><thead><tr><th>指标 / 取数方式</th><th>数据情况</th><th>已存数据和出处</th><th>用在哪些小节</th></tr></thead><tbody data-field-rows></tbody></table></div><div class="gsdata-pager"><button data-prev>上一页</button><span data-page></span><button data-next>下一页</button></div></section>'
      + '<section data-overview hidden></section>'
      + '<div data-layout><aside><label>筛选小节<select data-filter></select></label><label>取数方式<select data-section-source></select></label><nav data-list aria-label="选择可研小节"></nav></aside><article data-detail></article></div>';
    document.body.append(d); d.showModal();
    const el = selector => d.querySelector(selector);
    const opened=identity(), readiness=root.GaibaoSectionDataReadiness;dialogIdentity=opened;
    const canBatchReview=!!(opened.token || opened.legacy), refreshButton=el('[data-refresh]'), reviewResult=el('[data-review-result]');
    if(canBatchReview)refreshButton.textContent='批量核对已有资料';
    let ctx, model, selected = standard.sections.find(s=>s.id===sectionId)?.id || standard.sections[0].id, filter = '', revision = 0, uploading = false;
    let tab=sectionId?'sections':'fields', page=1, loading=false, checking=false, savingCondition=false, savingWeb=false, webDraftDirty=false, batchPlan, queuedRefresh=false, autoPaused=false, lastInputs=sourceInputs(), lastRead='';
    let actionGroups=[],activeAction='',listView='all',lastReadAt,exporting=false,exportMessage='';
    if(webReview)el('[data-web-review]').open=true;
    const conditionDrafts=new Map();
    let methodDraft;
    const routeCache = new Map();
    const filters = [['','全部小节'],['auto_confirmed','含 AI 自动确认'],['candidate','含待核对值'],['lead','含仅作线索'],['conflict','有差异'],['missing','缺必需字段'],['partial','部分记录缺项'],['condition_pending','待确认适用'],['method_not_selected','含本轮未选用'],['unknown','数据库未核对'],['supporting','需核对配套资料']];
    el('[data-requirement]').insertAdjacentHTML('beforeend','<option value="conditional">条件必需</option><option value="market-priority">优先市场指标（17项）</option>');
    function routes(code) {
      if (!routeCache.has(code)) routeCache.set(code,sourceRoutes(standard.sourcePolicy(code)));
      return routeCache.get(code);
    }
    function hasRoute(code,route) {return !route || routes(code).some(([kind])=>kind===route);}
    function routeTags(code) {
      const items=routes(code);
      if (!items.length) return '';
      const location=typeof project==='undefined'?'':project?.location || '';
      const official=items.some(([kind])=>kind==='web')?root.GaibaoSectionDataSources?.officialSource?.(code,location):null;
      const link=official && /^https?:\/\/[^\s]+$/i.test(official.url)?'<small class="gsdata-official-source"><a href="'+esc(official.url)+'" target="_blank" rel="noopener noreferrer">'+esc(official.label)+'</a></small>':'';
      return '<div class="gsdata-routes">'+items.map(([kind,label,title])=>'<span class="gsdata-route" data-route="'+kind+'" title="'+title+'">'+label+'</span>').join('')+'</div>'+link;
    }
    function renderStage() {
      const state=workflow?.key===opened.key?workflow:null;
      el('[data-stage]').dataset.state=state?.status || 'idle';
      el('[data-stage]').textContent=state?stages[state.stage]+' · '+({running:'处理中',completed:'本阶段已更新',failed:'未完成',viewing:'查看清单'}[state.status] || '状态已更新')+(state.message?'：'+state.message:''):'上传材料、查找资料、人工核对、采用财务测算和生成报告时，都可以查看这份清单。';
    }
    function chooseSection({sectionId}={}) {
      if(sectionId && standard.sections.some(s=>s.id===sectionId)) {
        selected=sectionId;tab='sections';filter='';el('[data-filter]').value='';el('[data-section-source]').value='';
        if(ctx && context()===ctx)render();
      }
    }
    selectDialog=chooseSection;updateStage=renderStage;renderStage();
    el('[data-filter]').innerHTML = filters.map(([value,label]) => '<option value="'+value+'">'+label+'</option>').join('');
    el('[data-filter]').onchange = e => {filter = e.target.value; render();};
    const sourceOptions=sourceFilters.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
    for (const selector of ['[data-field-source]','[data-section-source]']) el(selector).innerHTML=sourceOptions;
    el('[data-section-source]').onchange=()=>render();
    el('[data-chapter]').innerHTML='<option value="">全部章节</option>'+[...new Set(standard.sections.map(s=>s.chapter))].map((title,i)=>'<option value="'+esc(title)+'">第 '+(i+1)+' 章 '+esc(title)+'</option>').join('');
    const fieldStates=Object.entries(readiness.labels).filter(([key])=>key!=='supporting');
    fieldStates.splice(fieldStates.findIndex(([key])=>key==='confirmed')+1,0,['auto_confirmed',autoLabel],['previously_confirmed','已有确认']);
    el('[data-field-state]').innerHTML='<option value="">全部情况</option>'+fieldStates.map(([key,label])=>'<option value="'+key+'">'+esc(label)+'</option>').join('');
    const tableFilters=['[data-field-search]','[data-chapter]','[data-requirement]','[data-field-state]','[data-field-source]'];
    for (const selector of tableFilters) el(selector).addEventListener(selector==='[data-field-search]'?'input':'change',()=>{
      if(selector==='[data-field-state]')listView='all';
      page=1;exportMessage='';renderTable();
      if(selector==='[data-requirement]'&&ctx)renderIntake();
    });
    el('[data-list-views]').onclick=e=>{
      const button=e.target.closest('[data-list-view]');
      if(!button)return;
      listView=button.dataset.listView;el('[data-field-state]').value='';exportMessage='';page=1;renderTable();
    };
    el('[data-export-xlsx]').onclick=()=>exportTable('xlsx');
    el('[data-export-print]').onclick=()=>exportTable('print');
    el('[data-review-actions]').onclick=e=>{
      const button=e.target.closest('[data-review-action]');
      if (!button || loading || !ctx || context()!==ctx) return;
      activeAction=button.dataset.reviewAction;listView='all';exportMessage='';
      for (const selector of tableFilters) el(selector).value='';
      page=1;tab='fields';render();el('[data-clear-review]').focus();
    };
    el('[data-clear-review]').onclick=()=>{activeAction='';exportMessage='';page=1;renderTable();el('[data-field-search]').focus();};
    el('[data-prev]').onclick=()=>{page--;renderTable();};el('[data-next]').onclick=()=>{page++;renderTable();};
    el('[data-tabs]').onclick=e=>{const button=e.target.closest('[data-tab]');if(button){tab=button.dataset.tab;render();}};
    d.addEventListener('click',e=>{const button=e.target.closest('[data-open-section]');if(button){chooseSection({sectionId:button.dataset.openSection});el('[data-detail]').focus();}});
    el('[data-close]').onclick = () => d.close();
    d.addEventListener('cancel',e => {if(uploading)e.preventDefault();});
    d.addEventListener('close',() => {
      ++revision;stopMonitoring();
      if(refreshDialog===onFieldsChanged)refreshDialog=null;
      if(updateKnowledge===renderKnowledge)updateKnowledge=null;
      if(selectDialog===chooseSection)selectDialog=null;
      if(updateStage===renderStage)updateStage=null;
      d.remove(); if (dialog === d) dialog = null;
    });
    function displayError(e) {
      ctx = null; el('[data-status]').textContent = e.message || '未能核对，请重新读取。';
      reviewResult.hidden=true;reviewResult.textContent='';
      el('[data-unmapped]').hidden=true;
      el('[data-list]').replaceChildren(); el('[data-detail]').replaceChildren(); el('[data-layout]').hidden = true;
      for(const selector of ['[data-field-rows]','[data-summary]','[data-overview]'])el(selector).replaceChildren();
      for(const selector of ['[data-tabs]','[data-summary]','[data-fields]','[data-overview]','[data-upload]','[data-conditions]','[data-web-controls]','[data-web-review]','[data-knowledge]','[data-material-review]','[data-review-actions]'])el(selector).hidden=true;
    }
    function tag(field) {
      const auto=automaticallyConfirmed(field), status=auto?'auto_confirmed':field.status;
      return '<span class="gsdata-tag" data-state="'+esc(status)+'">'+esc(auto?autoLabel:readiness.labels[status])+'</span>';
    }
    function sourceLink(url) {
      if(typeof url!=='string' || !/^https?:\/\/[^\s]+$/i.test(url))return '';
      return '<small><a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">打开网页出处</a></small>';
    }
    function financeTag(field) {return field.financeStatus?'<small class="gsdata-finance" data-finance="'+field.financeStatus+'">财务测算：'+({adopted:'已与当前测算采用记录对应',unknown:'尚未核对采用情况',not_adopted:'尚未采用这项字段数据'}[field.financeStatus])+'</small>':'';}
    function webButton(code) {
      const count=ctx.webArchive.filter(row=>row.code===code).length;
      return count?'<button data-open-web="'+esc(code)+'">查看网页（'+count+'）</button>':'';
    }
    function renderKnowledge() {
      const panel=el('[data-knowledge]');
      const visible=!!root.GaibaoSectionDataKnowledge && !!ctx && context()===ctx && ctx.databaseStatus==='loaded';
      panel.hidden=!visible;
      if(!visible)return;
      const entry=knowledge?.key===JSON.stringify(ctx.scope)?knowledge:null;
      const result=entry?.result;
      const candidates=result?.candidates||[];
      panel.querySelector('summary').textContent='知识库取数 · '+(entry?.pending?'正在查找':candidates.length+' 条候选');
      const names={personal_knowledge:'个人笔记',company_knowledge:'公司 Wiki'};
      const statuses={timeout:'查找超时',unauthorized:'没有读取权限',stale:'项目已切换',failed:'查找失败'};
      const notes=(result?.outcomes||[]).map(outcome=>(names[outcome.source]||'知识库')+'：'+(outcome.status==='searched'
        ?'本次读取 '+outcome.documentsRead+' 篇，找到 '+outcome.matches+' 条。'+(outcome.coverage||'')
        :statuses[outcome.status]||'此次未核对'));
      if (ctx.scope.legacy || ctx.scope.formalProjectId) notes.push('项目清单仅查询公司 Wiki。');
      el('[data-knowledge-status]').textContent=(!result?'正在读取知识库。':result.failed?'知识库读取失败，可用清单顶部按钮重新读取。':'知识库命中先列为候选。核对后可在项目数据库录入并用于报告。')+' '+notes.join(' ');
      const labels=new Map(ctx.catalog.fields.map(field=>[field.code,field.label]));
      const citation=row=>[names[row.sourceType],row.sourceName,row.revision!=null?'版本 '+row.revision:'',row.location,row.effectiveDate,row.expiryDate].filter(Boolean);
      const list=el('[data-knowledge-list]');
      list.innerHTML=candidates.map((row,index)=>'<li><strong>'+esc(labels.get(row.fieldCode)||row.fieldCode)+'</strong> · '+esc([row.value,row.unit].filter(v=>v!=null&&v!=='').join(' '))
        +'<br><small>'+esc(citation(row).join(' · '))+'</small><br>'+esc(row.excerpt)+sourceLink(row.sourceRef)
        +(ctx.canEdit && labels.has(row.fieldCode)?'<button type="button" data-knowledge-candidate="'+index+'">核对并录入</button>':'')+'</li>').join('');
      list.querySelectorAll('[data-knowledge-candidate]').forEach(button=>button.onclick=()=>{
        if(context()!==ctx || knowledge!==entry || !ctx.canEdit || !root.FeasibilityFieldsUI?.open)return;
        const row=candidates[Number(button.dataset.knowledgeCandidate)];
        const source=[...citation(row),row.sourceRef,row.excerpt].filter(Boolean).join(' · ').slice(0,2000);
        d.close();
        root.FeasibilityFieldsUI.open({candidate:{...ctx.scope,code:row.fieldCode,value:row.value,unit:row.unit,source,version:ctx.databaseVersion}});
      });
    }
    function renderIntake() {
      const review=el('[data-web-review]'), archive=ctx.webArchive;
      const progress=root.WebResearch?.restoreBatchJob?.();
      batchPlan=publicSearchPlan(ctx,{model,
        marketPriority:el('[data-requirement]').value==='market-priority'
      });
      renderKnowledge();
      const count=batchPlan?.publicCount+batchPlan?.listingCount||0;
      el('[data-web-controls]').hidden=!ctx.canReviewWeb || !root.WebResearch?.batchSearchGaps;
      el('[data-web-count]').textContent=count?'可联网查公开数据 '+(batchPlan.publicFieldCount??batchPlan.publicCount)+' 项、挂牌线索 '+(batchPlan.listingFieldCount??batchPlan.listingCount)+' 项，共 '+count+' 个地区和时间查询目标':'当前没有可批量联网查的缺项';
      el('[data-batch-start]').disabled=!count||progress?.status==='running';
      el('[data-batch-progress]').hidden=!progress?.indicatorBatch;
      review.hidden=!archive.length;
      review.querySelector('summary').textContent='网页数据核对 · '+archive.filter(r=>!r.reviewedFact).length+' 条待确认 · '+archive.filter(r=>r.reviewedFact).length+' 条已采用';
      if(!webDraftDirty)renderWebChoices();
      const materials=ctx.evidence.materialReview||[], box=el('[data-material-review]');
      box.hidden=!materials.length;
      box.querySelector('summary').textContent='逐份材料识别结果 · '+materials.length+' 份';
      box.querySelector('ul').innerHTML=materials.map(m=>{
        const pageList=pages=>pages.slice(0,16).join('、')+' 页'+(pages.length>16?'等（共 '+pages.length+' 页）':'');
        const pages=[m.unreadPages.length?'未读到第 '+pageList(m.unreadPages):'',m.sparsePages.length?'文字较少，建议核对第 '+pageList(m.sparsePages):''];
        const notes=[...pages,m.unresolvedCount?m.unresolvedCount+' 种指标已定位、口径待核对':'',m.historical?'旧资料未记录原件读取范围，可重新解析核对':''].filter(Boolean);
        return '<li><strong>'+esc(m.title)+'</strong> · '+esc(m.message)+' · '+m.fieldCount+' 种指标 / '+m.candidateCount+' 条候选'+
          (notes.length?'<small>'+esc(notes.join(' · '))+'</small>':'')+
          (m.fieldCodes.length?'<small>'+esc(m.fieldCodes.map(code=>ctx.catalog.fields.find(f=>f.code===code)?.label||code).join('、'))+'</small>':'')+'</li>';
      }).join('');
    }
    function renderWebChoices(selectId) {
      const picker=el('[data-web-pick]'), previous=selectId??picker.value;
      const rows=ctx.webArchive;
      const titles=new Map(ctx.catalog.fields.map(field=>[field.code,field.label]));
      picker.innerHTML='<option value="">请选择来源</option>'+rows.map(r=>'<option value="'+esc(r.id)+'">'+esc([titles.get(r.code)||r.code,r.title,r.period||r.publishedAt,r.reviewedFact?'已采用':'待确认'].filter(Boolean).join(' · '))+'</option>').join('');
      picker.value=rows.some(r=>String(r.id)===previous)?previous:'';
      renderWebForm(picker.value);
    }
    function renderWebForm(id) {
      const box=el('[data-web-form]'), row=ctx.webArchive.find(r=>String(r.id)===id);
      box.replaceChildren();
      if(!row)return;
      const matches=(ctx.evidence.byCode[row.code]?.evidence||[]).filter(item=>item.kind==='web'&&item.url===row.url&&item.status==='candidate'&&!item.unitPending);
      const fact=row.indicatorFact||(matches.length===1?{value:matches[0].value,period:matches[0].period,scopeText:matches[0].scopeText}:{});
      const field=ctx.catalog.fields.find(f=>f.code===row.code);
      const label=(caption,key,value,type='text')=>'<label>'+caption+'<input required type="'+type+'" name="'+key+'" value="'+esc(value??'')+'"></label>';
      box.innerHTML='<p>'+sourceLink(row.url)+(row.listing?' · 仅作挂牌线索，需要日期和样本口径。':'')+'</p>'
        +(fact.sampleRef||fact.dateBasis?'<p>'+esc([fact.sampleRef,fact.dateBasis].filter(Boolean).join(' · '))+'</p>':'')
        +(row.reviewedFact||!ctx.canReviewWeb?'<p>'+esc([fact.value,fact.unit,fact.publisher,fact.publishedAt,fact.period,fact.scopeText].filter(Boolean).join(' · '))+'</p><p>'+esc(fact.excerpt||row.excerpt)+'</p>'
          :'<form><div class="gsdata-filters">'+label('原文取值','value',fact.value)+label('发布机构','publisher',fact.publisher||row.publisher)+label(row.listing?'网页标注日期':'发布日期','publishedAt',fact.publishedAt||row.publishedAt,'date')+label('数据所属时间','period',fact.period||row.period)+label('地区、样本和统计口径','scopeText',fact.scopeText)+'</div><p>单位：'+esc(field?.unit||'无')+'</p><label>原文摘录<textarea name="excerpt" required rows="3">'+esc(fact.excerpt||row.excerpt)+'</textarea></label><div class="gsdata-meta"><button type="submit">确认采用</button><button type="button" data-cancel-web>放弃编辑</button></div></form>');
    }
    el('[data-web-pick]').onchange=e=>{webDraftDirty=false;el('[data-web-message]').textContent='';renderWebForm(e.target.value);};
    el('[data-web-form]').oninput=()=>{webDraftDirty=true;};
    el('[data-web-form]').onclick=e=>{if(e.target.closest('[data-cancel-web]')){webDraftDirty=false;renderWebForm(el('[data-web-pick]').value);}};
    el('[data-web-form]').onsubmit=async e=>{
      e.preventDefault();
      if(savingWeb||context()!==ctx||!ctx.canReviewWeb||!sameIdentity(opened))return;
      const row=ctx.webArchive.find(r=>String(r.id)===el('[data-web-pick]').value);
      if(!row)return;
      const notice=el('[data-web-message]'), button=e.target.querySelector('[type="submit"]');
      const fact=Object.fromEntries(new FormData(e.target));fact.unit=ctx.catalog.fields.find(f=>f.code===row.code)?.unit||'';
      savingWeb=true;button.disabled=true;notice.textContent='正在核对并保存…';
      try{
        await root.WebResearch.reviewIndicator(row.id,row.code,fact,ctx.scope);
        if(!d.open||!sameIdentity(opened))return;
        webDraftDirty=false;notice.textContent='已确认采用，对应小节下次生成时可取用。';
        savingWeb=false;await load();
      }catch(error){if(d.open&&sameIdentity(opened))notice.textContent='未保存：'+error.message;}
      finally{savingWeb=false;button.disabled=false;}
    };
    d.addEventListener('click',e=>{
      const action=e.target.closest('[data-open-web]');
      if(!action||context()!==ctx)return;
      webDraftDirty=false;
      const first=ctx.webArchive.find(row=>row.code===action.dataset.openWeb);
      const review=el('[data-web-review]');review.open=true;renderWebChoices(String(first?.id||''));
      review.scrollIntoView?.({block:'nearest'});
    });
    el('[data-batch-start]').onclick=()=>{
      if(context()!==ctx||!ctx.canReviewWeb||!batchPlan?.items.length)return;
      if(!root.confirm('开始联网查 '+(batchPlan.publicCount+batchPlan.listingCount)+' 个目标？同一个指标可能分地区或时间查询。结果会在清单中按证据情况显示。'))return;
      try {
        root.WebResearch.batchSearchGaps(batchPlan.items,{indicatorBatch:true,maxResults:3,concurrency:2});
        d.close();
      } catch(error){el('[data-batch-message]').textContent=error.message;}
    };
    el('[data-batch-progress]').onclick=()=>{if(root.WebResearch.openIndicatorBatch())d.close();};
    function reviewActionLabel(group) {
      return ['document','web','multiple_documents'].includes(group.kind) && group.sourceTitles.length
        ? group.label+' · '+group.sourceTitles.join('、') : group.label;
    }
    function renderReviewActions() {
      const review=root.GaibaoReviewActions;
      actionGroups=review?.buildActions(model.fields,ctx.evidence.materialReview) || [];
      const box=el('[data-review-actions]');
      box.hidden=!actionGroups.length;
      if (!actionGroups.some(group=>group.key===activeAction)) activeAction='';
      const groups=el('[data-review-groups]');
      if (!actionGroups.length) {groups.replaceChildren();return;}
      const count=actionGroups.reduce((total,group)=>total+group.codes.length,0);
      const required=actionGroups.reduce((total,group)=>total+group.requiredCount,0);
      box.querySelector('summary').textContent='下一步核对 · '+actionGroups.length+' 组，涉及 '+count+' 个指标，当期必需 '+required+' 项';
      groups.innerHTML=Object.entries(review.stages).map(([stage,label])=>{
        const entries=actionGroups.filter(group=>group.stage===stage);
        if(!entries.length)return '';
        const fields=entries.reduce((total,group)=>total+group.codes.length,0);
        return '<section data-review-stage="'+stage+'"><strong>'+esc(label)+' · '+fields+' 项</strong><ul>'
          +entries.map(group=>'<li><button data-review-action="'+esc(group.key)+'">'+esc(reviewActionLabel(group))+'</button> · '+group.codes.length+' 项'
            +(group.requiredCount?' · 当期必需 '+group.requiredCount+' 项':'')+'<small>'+esc(group.instruction)+'</small></li>').join('')+'</ul></section>';
      }).join('');
    }
    function filteredTable() {
      const action=actionGroups.find(group=>group.key===activeAction);
      const query=el('[data-field-search]').value.trim().toLocaleLowerCase(), chapter=el('[data-chapter]').value,
        requirement=el('[data-requirement]').value,state=el('[data-field-state]').value,route=el('[data-field-source]').value;
      const inRequirement=f=>!requirement||(requirement==='market-priority'
        ?root.GaibaoSectionDataSources?.marketPriorityCodes.includes(f.code):f.requirement===requirement);
      const inView=f=>listView==='all'||(listView==='missing'?f.status==='missing':
        f.evidence.length&&['confirmed','candidate','conflict','partial','condition_pending'].includes(f.status));
      const rows=model.fields.filter(f=>inView(f) && (!action||action.codes.includes(f.code)) && (!chapter||f.sections.some(s=>s.chapter===chapter)) && inRequirement(f) && matchesState(f,state)
        && hasRoute(f.code,route) && (!query||[f.code,f.label,...f.evidence.map(r=>[r.value,r.source,r.location].join(' '))].join(' ').toLocaleLowerCase().includes(query)));
      return {rows,action};
    }
    async function exportTable(format) {
      if(loadUnavailable()||loading||exporting)return;
      const {rows,action}=filteredTable();
      if(!rows.length)return;
      const exportingContext=ctx;
      const categoryLabels=new Map((ctx.catalog.categories||[]).map(item=>[item.id,item.label]));
      const groups=new Map((ctx.catalog.groups||[]).map(item=>[item.id,item]));
      const entities=new Map((ctx.catalog.entities||[]).map(item=>[item.id,item.label]));
      const filterLabels=tableFilters.slice(1).map(selector=>el(selector)).filter(input=>input.value).map(input=>input.selectedOptions[0]?.textContent);
      const keyword=el('[data-field-search]').value.trim();
      const sheet={projectName:ctx.projectName||'当前研究轮次',asOf:lastReadAt.toLocaleString('zh-CN',{hour12:false}),
        scopeLabel:[listViews[listView],...filterLabels,keyword&&('关键词 '+keyword),action&&reviewActionLabel(action)].filter(Boolean).join(' · '),
        rows:rows.map(f=>{
          const group=groups.get(f.groupId);
          const requirement={required:'小节必需',optional:'小节补充',supplementary:'专项补充',conditional:'条件必需'}[f.requirement];
          const values=f.evidence.map(r=>[r.value,r.unit].filter(v=>v!=null&&v!=='').join(' '));
          const gaps=f.missingRows.length?'以下记录尚未确认齐备：'+f.missingRows.map(r=>r.label).join('、'):'';
          const sections=f.sections.map(s=>s.id+' '+s.title+' · '+(s.kind==='required'?'必需':s.kind==='optional'?'补充':s.applicable===true?'条件必需（适用）':s.applicable===false?'条件必需（不适用）':'条件必需（待判断）'));
          const notes=[f.note,gaps];
          if(['missing','partial','unknown','condition_pending'].includes(f.status)) notes.push(standard.sourcePolicy(f.code)?.method);
          return {name:f.label,fieldKey:f.code,category:categoryLabels.get(group?.categoryId),table:entities.get(f.entityId),unit:f.unit,
            status:automaticallyConfirmed(f)?'AI 自动确认':readiness.labels[f.status],requirement,sections,
            value:values.length===1&&(!f.evidence[0].unit||f.evidence[0].unit===f.unit)?f.evidence[0].value:values,
            source:f.evidence.map(r=>[recordLabel(r),r.scopeLabel,r.source,r.location,r.publishedAt,r.period,r.scopeText,r.url].filter(Boolean).join(' · ')),
            nextStep:notes.filter(Boolean)};
        })};
      exportMessage='';
      try {
        if(format==='print') printIndicatorTable(sheet);
        else {
          exporting=true;renderExportActions(rows);
          const XLSX=await loadSpreadsheet();
          if(!d.open||context()!==exportingContext)return;
          const workbook=root.GaibaoIndicatorTableExport.buildWorkbook(XLSX,sheet);
          const filename=(sheet.projectName+'-'+sheet.scopeLabel).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').slice(0,90);
          XLSX.writeFile(workbook,filename+'.xlsx',{cellStyles:true});
        }
      } catch(error) {exportMessage=error.message||'清单导出失败，请重试。';}
      finally {
        exporting=false;
        if(d.open&&ctx&&context()===ctx)renderExportActions(filteredTable().rows);
      }
    }
    function loadUnavailable() {return !ctx || context()!==ctx || ctx.databaseStatus!=='loaded';}
    function renderExportActions(rows) {
      for(const button of d.querySelectorAll('[data-list-view]'))button.setAttribute('aria-pressed',String(button.dataset.listView===listView));
      el('[data-export-xlsx]').disabled=el('[data-export-print]').disabled=loadUnavailable()||exporting||!rows.length;
      el('[data-export-status]').textContent=exportMessage||(exporting?'正在生成 Excel…':listView==='missing'?'只列已核对来源后仍缺的指标。部分记录缺项和待确认适用可在全部指标里筛选。':listView==='found'?'列出有取值或候选证据的指标，并保留核查状态。仅有线索可在全部指标里筛选。':'Excel 和打印版均包含当前筛选范围内的所有页。');
    }
    function renderTable() {
      if (!ctx || context()!==ctx) return;
      const {rows,action}=filteredTable();
      el('[data-active-review]').hidden=!action;
      el('[data-active-review] span').textContent=action?'当前任务 · '+reviewActionLabel(action):'';
      renderExportActions(rows);
      const pages=Math.max(1,Math.ceil(rows.length/30));page=Math.min(Math.max(1,page),pages);
      el('[data-field-total]').textContent='筛选到 '+rows.length+' 个指标；当前显示 '+(rows.length?(page-1)*30+1:0)+'—'+Math.min(rows.length,page*30)+' 个。';
      el('[data-page]').textContent=page+' / '+pages;el('[data-prev]').disabled=page===1;el('[data-next]').disabled=page===pages;
      el('[data-field-rows]').innerHTML=rows.slice((page-1)*30,page*30).map(f=>{
        const evidence=f.evidence.map(r=>'<div class="gsdata-evidence"><b>'+esc([r.value,r.unit].filter(v=>v!=null&&v!=='').join(' '))+'</b><small>'+esc([recordLabel(r),r.scopeLabel,r.source,r.location,r.publishedAt,r.period,r.scopeText].filter(Boolean).join(' · '))+'</small>'+sourceLink(r.url)+'</div>');
        const gaps=f.missingRows.length?'<p class="gsdata-gap">'+esc('以下记录的该项尚未确认齐备：'+f.missingRows.map(r=>r.label).join('、'))+'</p>':'';
        return '<tr data-indicator="'+esc(f.code)+'"><th scope="row">'+esc(f.label)+'<small>'+esc(f.code)+'</small>'+(f.unit?'<small>单位：'+esc(f.unit)+'</small>':'')+routeTags(f.code)+'</th><td>'+tag(f)+reviewDetails(f.review)+financeTag(f)+(f.note?'<p>'+esc(f.note)+'</p>':'')+gaps+'</td><td>'
          +(evidence.length?evidence.slice(0,3).join('')+(evidence.length>3?'<details><summary>再看 '+(evidence.length-3)+' 条记录</summary>'+evidence.slice(3).join('')+'</details>':''):'<span class="gsdata-empty">'+(f.status==='unknown'?'本次读取不完整，暂不能判断有无。':'在本次已核对的数据里暂未找到。')+'</span>')+uploadMatchNote(f)+webButton(f.code)+'</td><td>'
          +(f.sections.length?f.sections.map(s=>'<button class="gsdata-section-link" data-open-section="'+esc(s.id)+'">'+esc(s.id+' '+s.title+' · '+(s.kind==='required'?'必需':s.kind==='conditional'?'条件必需':'补充'))+'</button>'+(s.condition?'<small>'+esc(s.condition)+'</small>':'')
            +(s.conditionAssessment?'<small title="'+esc(s.conditionAssessment.reason)+'">'+assessmentLabel(s.conditionAssessment)+'</small>':'')).join(''):'专项补充；当前目录尚未单列用途')+'</td></tr>';
      }).join('') || '<tr><td colspan="4">没有符合条件的指标。可换个关键词或筛选条件。</td></tr>';
    }
    function renderOverview() {
      const expanded=el('[data-overview]').querySelector('details')?.open;
      function sectionRow(section) {
        const count=section.counts;
        const automatic=[...section.requiredFields,...section.conditionalFields].filter(automaticallyConfirmed).length;
        return '<tr><th><button data-open-section="'+esc(section.id)+'">'+esc(section.id+' '+section.title)+'</button><small>'+esc(readiness.labels[section.status])+'</small></th>'
          +'<td>'+count.total+'</td><td>'+count.confirmed+'<small>'+automatic+' / '+(count.confirmed-automatic)+'</small></td><td>'+count.missing+'</td>'
          +'<td>'+count.candidate+' / '+(count.lead??0)+' / '+count.conflict+' / '+count.partial+'</td><td>'+count.condition_pending+'</td><td>'+count.unknown+' / '+count.not_applicable+' / '+(count.method_not_selected??0)+'</td></tr>';
      }
      el('[data-overview]').innerHTML='<details'+(expanded?' open':'')+'><summary>展开 '+model.chapters.length+' 章 / '+model.sections.length+' 小节汇总表（含条件必需，按小节分别计数）</summary><div class="gsdata-table-wrap"><table class="gsdata-table"><thead><tr><th>章节 / 小节</th><th>所需指标</th><th>✅ 已确认<small>AI 自动 / 已有</small></th><th>❌ 缺数据</th><th>待核对 / 仅作线索<small>冲突 / 部分缺项</small></th><th>待确认适用</th><th>尚未核对 / 不适用 / 本轮未选用</th></tr></thead><tbody>'
        +model.chapters.map(chapter=>'<tr class="gsdata-chapter"><th colspan="7">第 '+esc(chapter.number)+' 章 '+esc(chapter.title)+'</th></tr>'+chapter.sections.map(sectionRow).join('')).join('')+'</tbody></table></div></details>';
    }
    function renderConditions() {
      const source=standard.conditions || {}, conditions=Array.isArray(source)?source:Object.values(source);
      const scope=tab==='sections'?standard.sections.filter(s=>s.id===selected):standard.sections;
      const used=new Set(scope.flatMap(s=>(s.conditional || []).map(c=>c.conditionId)));
      const choices=conditions.filter(c=>used.has(c.id));
      const box=el('[data-conditions]');box.hidden=!choices.length;
      renderMethodPlan();
      if(!choices.length)return;
      const assessments=model.conditionAssessments || {};
      const automatic=choices.filter(c=>typeof assessments[c.id]?.applicable==='boolean' &&
        !['report_scope','source_scope'].includes(assessments[c.id].confirmationMethod));
      const fromMaterial=choices.filter(c=>assessments[c.id]?.confirmationMethod==='source_scope');
      const excluded=choices.filter(c=>assessments[c.id]?.confirmationMethod==='report_scope');
      const pending=choices.filter(c=>!assessments[c.id] && standard.conditionApplicable(c.id,ctx.conditionDecisions || {})===null);
      const pendingIds=new Set(pending.map(c=>c.id));
      const impacted=new Set(scope.flatMap(s=>(s.conditional||[]).filter(c=>pendingIds.has(c.conditionId)).map(c=>c.code)));
      box.querySelector('summary').textContent=(tab==='sections'?'本小节的项目适用情况':'项目适用情况')
        +(automatic.length?' · '+automatic.length+' 组由 AI 自动判定':'')
        +(fromMaterial.length?' · '+fromMaterial.length+' 组按材料定位到核对范围':'')
        +(excluded.length?' · '+excluded.length+' 组已按本轮报告范围排除':'')
        +' · '+pending.length+' 组规则待确认，涉及 '+impacted.size+' 个指标';
      function assessmentDetails(id) {
        const assessment=assessments[id];
        if (typeof assessment?.applicable!=='boolean') return '';
        const references=(assessment.evidence || []).map(item=>[item.source,item.location].filter(Boolean).join(' · ')).filter(Boolean);
        return '<div class="gsdata-condition-assessment" data-condition-assessment="'+esc(id)+'"><strong>'+assessmentLabel(assessment)+'</strong>'
          +(assessment.reason?'<p>'+esc(assessment.reason)+'</p>':'')
          +(references.length?'<ul>'+references.map(reference=>'<li>'+esc(reference)+'</li>').join('')+'</ul>':'')+'</div>';
      }
      if(ctx.scope.legacy){
        const visible=choices.filter(c=>pendingIds.has(c.id) || assessments[c.id]);
        el('[data-condition-list]').innerHTML=visible.length?'<p class="gsdata-condition-intro">这里展示旧项目的适用情况。要手工确认或更改，请到对应的研究轮次。</p>'+visible.map(c=>'<div class="gsdata-condition-item">'+esc(c.label)+assessmentDetails(c.id)+'</div>').join(''):'';
        return;
      }
      el('[data-condition-list]').innerHTML=choices.map(c=>{
        const value=conditionDrafts.has(c.id)?conditionDrafts.get(c.id):standard.conditionApplicable(c.id,ctx.conditionDecisions || {});
        return '<div class="gsdata-condition-item"><div class="gsdata-condition"><label>'+esc(c.label)+'<small>'+esc(c.description || '')+'</small><select data-condition="'+esc(c.id)+'"'+(!ctx.canEdit?' disabled':'')+'><option value=""'+(value===null?' selected':'')+'>'+(assessments[c.id]?esc(assessmentLabel(assessments[c.id])):'未人工确认')+'</option><option value="true"'+(value===true?' selected':'')+'>适用本项目</option><option value="false"'+(value===false?' selected':'')+'>不适用本项目</option></select></label><button data-save-condition="'+esc(c.id)+'"'+(!ctx.canEdit || !root.GaibaoSectionDataUse.saveConditionDecision?' disabled':'')+'>确认并保存</button></div>'+assessmentDetails(c.id)+'</div>';
      }).join('');
    }
    function renderMethodPlan() {
      const methods=root.GaibaoAutoApplicability?.reportMethodPlanChoices || [];
      const panel=el('[data-method-plan]');
      panel.hidden=ctx.scope.legacy || !methods.length || typeof root.GaibaoSectionDataUse?.saveReportMethodPlan!=='function';
      if(panel.hidden)return;
      const omitted=methodDraft || new Set(ctx.reportMethodPlan?.omitted || []);
      const disabled=savingCondition || !ctx.canEdit;
      el('[data-method-options]').innerHTML=methods.map(method=>'<div><label><input type="checkbox" data-omit-method="'+esc(method.id)+'"'
        +(omitted.has(method.id)?' checked':'')+(disabled?' disabled':'')+'> '+esc(method.label)+'</label></div>').join('');
      el('[data-save-method-plan]').disabled=disabled;
      el('[data-reset-method-plan]').disabled=disabled || !ctx.reportMethodPlan;
    }
    el('[data-method-options]').onchange=()=>{
      methodDraft=new Set([...d.querySelectorAll('[data-omit-method]:checked')].map(input=>input.dataset.omitMethod));
    };
    async function saveMethodPlan(reset=false) {
      if(savingCondition || !ctx || context()!==ctx || !ctx.canEdit)return;
      const omitted=[...d.querySelectorAll('[data-omit-method]:checked')].map(input=>input.dataset.omitMethod);
      const plan=reset?null:{version:root.GaibaoAutoApplicability.reportMethodPlanVersion,omitted};
      const message=el('[data-method-message]');
      savingCondition=true;
      renderMethodPlan();
      message.textContent='正在保存本轮分析范围…';
      try {
        await root.GaibaoSectionDataUse.saveReportMethodPlan(plan);
        if(!d.open || !sameIdentity(opened))return;
        methodDraft=undefined;
        message.textContent=reset?'已恢复逐项判断。':'本轮分析范围已保存。';
      }catch(error){if(d.open && sameIdentity(opened))message.textContent='保存失败。'+(error.message || '请稍后再试。');}
      finally {
        savingCondition=false;
        if(d.open && sameIdentity(opened))await load({refresh:false});
      }
    }
    el('[data-save-method-plan]').onclick=()=>saveMethodPlan();
    el('[data-reset-method-plan]').onclick=()=>saveMethodPlan(true);
    el('[data-condition-list]').onchange=event=>{
      const select=event.target.closest('[data-condition]');if(select)conditionDrafts.set(select.dataset.condition,select.value===''?null:select.value==='true');
    };
    el('[data-condition-list]').onclick=async event=>{
      const button=event.target.closest('[data-save-condition]');if(!button || savingCondition || !ctx || context()!==ctx || !ctx.canEdit)return;
      const id=button.dataset.saveCondition,select=[...d.querySelectorAll('[data-condition]')].find(s=>s.dataset.condition===id),value=select.value;
      savingCondition=true;button.disabled=true;select.disabled=true;el('[data-condition-message]').textContent='正在保存适用情况…';
      try {
        await root.GaibaoSectionDataUse.saveConditionDecision(id,value===''?null:value==='true');
        if(!d.open || !sameIdentity(opened))return;
        conditionDrafts.delete(id);
        el('[data-condition-message]').textContent='已保存本轮适用情况，清单已按该条件更新。';
        savingCondition=false;await load({refresh:false});
      }catch(error){if(d.open && sameIdentity(opened))el('[data-condition-message]').textContent='未保存：'+(error.message || '请稍后再试。');}
      finally{savingCondition=false;button.disabled=false;select.disabled=false;}
    };
    function render() {
      if (!ctx || context() !== ctx) return displayError(new Error('项目或输入已变化，请重新读取。'));
      model=readiness.build(standard,ctx);
      for(const selector of ['[data-tabs]','[data-summary]'])el(selector).hidden=false;
      el('[data-fields]').hidden=tab!=='fields';el('[data-overview]').hidden=tab!=='sections';el('[data-layout]').hidden=tab!=='sections';
      d.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
      const count=model.counts;
      const reviewed=model.reviewCounts;
      const supplements=count.total-model.requiredCount-model.conditionalCount;
      el('[data-summary]').innerHTML='<strong>'+(count.total?'完整目录 '+count.total+' 个指标':'字段目录暂未读到，请重新读取')+'</strong> · 小节必需 '+model.requiredCount+' 个 · 条件必需 '+model.conditionalCount+' 个 · 补充 '+supplements+' 个 · ✅ 已确认 '+count.confirmed
        +'（AI 自动确认 '+(reviewed?.automaticConfirmed??0)+'，已有确认 '+(reviewed?.previouslyConfirmed??count.confirmed)+'）'
        +' · ❌ 缺数据 '+count.missing+' · 已找到待核对 '+count.candidate+' · 仅作线索 '+(count.lead??0)+' · 冲突 '+count.conflict+' · 部分缺项 '+count.partial+' · 待确认适用 '+count.condition_pending+' · 尚未核对 '+count.unknown+' · 不适用 '+count.not_applicable+' · 本轮未选用 '+(count.method_not_selected??0)
        + '<small>生成初稿可按小节开始。条件指标只在本项目明确适用时必需，补充指标按需选用。财务结论和依据清单仍须核对相应测算和文件。</small>'
        +'<small>证据评分达到 90 分且通过来源、日期、单位、口径和取值一致性检查，才可自动确认。60–89 分待核对，低于 60 分仅作线索。是否适用另按项目事实判断。已确认项仍需结合小节所需的配套资料。打开时自动更新，其他页面的数据每 15 秒核对一次。最后读取 '+esc(lastRead)+'</small>';
      renderReviewActions();renderTable();renderOverview();renderStage();renderIntake();
      if(tab==='fields'){renderConditions();return;}
      const route=el('[data-section-source]').value;
      const sections = model.sections.filter(s => {
        const required = [...s.requiredFields,...s.conditionalFields];
        const matchesFilter = !filter || (filter === 'supporting' ? s.supportingEvidence?.length : required.some(f=>matchesState(f,filter)) || (filter === 'missing' && s.gaps.length));
        return matchesFilter && [...required,...s.optionalFields].some(f=>hasRoute(f.code,route));
      });
      if (!sections.some(s => s.id === selected)) selected = sections[0]?.id;
      renderConditions();
      el('[data-list]').innerHTML = sections.map(s => '<button data-section="'+esc(s.id)+'" aria-current="'+(s.id === selected)+'"><span>'+esc(s.id+' '+s.title)+'</span><small>'+esc(readiness.labels[model.sections.find(r=>r.id===s.id).status])+'</small></button>').join('');
      const section = sections.find(s => s.id === selected);
      const detail = el('[data-detail]');
      if (!section) {detail.textContent = '没有符合筛选条件的小节。'; return;}
      const fields = new Map(ctx.catalog.fields.map(f => [f.code,f]));
      const candidates = [];
      function conditionNote(field) {
        if (!field.condition) return '';
        const assessment=field.conditionAssessment;
        let state=field.applicable===null?(ctx.scope.legacy?'适用情况待核对。':'请在上方“项目适用情况”确认。'):field.applicable?'本轮已确认适用。':'本轮已确认不适用。';
        if (assessment) state=assessmentLabel(assessment)+'。'+(assessment.reason || '');
        const condition=field.condition.endsWith('。')?field.condition:field.condition+'。';
        return '<p class="gsdata-condition-note">'+esc(condition+state)+'</p>';
      }
      function cards(projectedFields) {
        return projectedFields.map(projected => {
          const code = projected.code;
          const f = fields.get(code), evidence = projected.evidence;
          return '<div class="gsdata-field" data-field="'+esc(code)+'"><div><strong>'+esc(f?.label || code)+'</strong> '+tag(projected)+'</div>'+reviewDetails(projected.review)+routeTags(code)+financeTag(projected)+(projected.note?'<p>'+esc(projected.note)+'</p>':'')
            +conditionNote(projected)
            + evidence.map(item => {
              const index = candidates.push({code,item})-1;
              const unitHelp = !item.unitPending ? '' : f?.unit === '套或间'
                ? '套或间待核实，请在来源标注【取数单位：套】或【取数单位：间】'
                : '分项单位待核实，请按工程量及单价原件，在来源注明【取数单位：实际单位】';
              return '<div class="gsdata-evidence"><b>'+esc([item.value,item.unit].filter(v => v != null && v !== '').join(' '))+'</b> · '+esc(recordLabel(item))
                + '<small>'+esc([item.scopeLabel,item.source,item.location,item.publishedAt,item.period,item.scopeText,item.conflict?'同一口径有不同取值':'',unitHelp].filter(Boolean).join(' · '))+'</small>'+sourceLink(item.url)+(item.excerpt?'<q>'+esc(item.excerpt)+'</q>':'')
                +(evidence.length>1?reviewDetails(item.review):'')
                +(ctx.canEdit && item.kind === 'material' && !item.reviewed ? '<button data-candidate="'+index+'">到数据库核对这条值</button>' : '')+'</div>';
            }).join('') + uploadMatchNote(f) + webButton(code) + '</div>';
        }).join('');
      }
      const byRoute=fields=>fields.filter(f=>hasRoute(f.code,route));
      const required=byRoute(section.requiredFields), conditional=byRoute(section.conditionalFields), optional=byRoute(section.optionalFields);
      const lines = !route && section.id === '8.1' ? root.GaibaoSectionDataUse.estimateLines(ctx.evidence,section) : [];
      const incomplete = section.gaps.map(gap=>({...gap,missing:gap.missing.filter(code=>hasRoute(code,route))})).filter(gap=>gap.missing.length);
      detail.innerHTML = '<small>'+esc(section.chapter)+'</small><h3>'+esc(section.id+' '+section.title)+'</h3><p>'+esc(section.question)+'</p><p>取数顺序　'+esc(section.sources.map(s => standard.sourceLabels[s]).join(' → '))+'</p>'
        + '<p class="gsdata-source-help">'+sourceHelp+'</p>'
        +(required.length?'<h4>必需字段</h4>'+cards(required):'')
        +(incomplete.length?'<h4>同条记录还缺的必需数据</h4><ul>'+incomplete.map(r=>'<li>'+esc(r.label)+' · '+esc(r.missing.map(c=>fields.get(c)?.label||c).join('、'))+'</li>').join('')+'</ul>':'')
        +(conditional.length?'<h4>条件必需指标</h4>'+cards(conditional):'')
        +(optional.length?'<details'+(route?' open':'')+'><summary>补充字段（'+optional.length+'）</summary>'+cards(optional)+'</details>':'')
        +(lines.length?'<h4>分项工程量复算</h4>'+lines.map(l => '<p>'+esc(l.item || '未命名分项')+' · '+(l.status==='fixed_price'?'已批准的固定总价 '+esc(l.statedWan)+' 万元':esc([l.quantity,l.unit].filter(v=>v!=null).join(' '))+' × '+esc(l.unitPrice??'待补')+' 元 · 复算 '+esc(l.amountWan??'—')+' 万元 · 填报 '+esc(l.statedWan??'—')+' 万元')+'<br>'+esc(l.reason)+'</p>').join(''):'')
        +(section.supportingEvidence?.length?'<h4>还需人工核对的配套资料</h4><ul>'+section.supportingEvidence.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>':'')
        +'<p class="gsdata-rule">'+esc(section.gapRule)+'</p><button data-db>打开项目数据库</button>';
      el('[data-db]').onclick = () => {if (context() === ctx) {d.close();root.FeasibilityFieldsUI.open();} else render();};
      detail.querySelectorAll('[data-candidate]').forEach(b => b.onclick = () => {
        if (context() !== ctx) return render();
        const {code,item} = candidates[Number(b.dataset.candidate)];
        const source=root.GaibaoSectionDataEvidence.candidateSource(item);
        d.close(); root.FeasibilityFieldsUI.open({candidate:{...ctx.scope,code,value:item.value,unit:item.unit,source,version:ctx.databaseVersion}});
      });
      detail.scrollTop = 0;
    }
    el('[data-list]').onclick = e => {const b=e.target.closest('[data-section]'); if(b){selected=b.dataset.section;render();}};
    async function load({refresh=true,showReview=false}={}) {
      if(uploading || loading || savingCondition || savingWeb)return;
      if(!sameIdentity(opened)) {invalidate();stopMonitoring();return displayError(new Error('项目或研究轮次已切换，请关闭清单后重新打开。'));}
      const current = ++revision;
      loading=true;autoPaused=false;lastInputs=sourceInputs();
      reviewResult.hidden=true;reviewResult.textContent='';
      el('[data-upload]').hidden = true;
      for(const selector of ['[data-layout]','[data-tabs]','[data-summary]','[data-fields]','[data-overview]','[data-review-actions]'])el(selector).hidden=true;
      refreshButton.disabled = true; el('[data-status]').textContent = '正在核对材料和数据库…';
      try {
        const next = await prepare({refresh});
        if (!d.open || revision !== current) return;
        if (!next || context() !== next) throw new Error('项目已切换，请重新打开。');
        ctx = next;lastReadAt=new Date();lastRead=lastReadAt.toLocaleTimeString();exportMessage='';autoPaused=ctx.databaseStatus==='unavailable';el('[data-upload]').hidden=!ctx.canEdit;
        loadKnowledge(ctx,{refresh});
        const custom=typeof chapters==='undefined'?[]:chapters.flatMap(c=>(c.sections||[]).filter(s=>!standard.findSection(c.name,s.t)).map(s=>c.name+' / '+s.t));
        const unmapped=el('[data-unmapped]');unmapped.hidden=!custom.length;
        unmapped.querySelector('summary').textContent='当前目录有 '+custom.length+' 节标题未匹配固定标准，需单独核对';
        unmapped.querySelector('ul').innerHTML=custom.map(t=>'<li>'+esc(t)+'</li>').join('');
        el('[data-status]').textContent = standard.sections.length+' 个小节 · '+ctx.standardVersion+' · '+ctx.databaseMessage + (ctx.evidence.diagnostics.length ? ' '+ctx.evidence.diagnostics.join(' ') : '');
        render();
        if(showReview && !queuedRefresh && ctx===next && ctx.databaseStatus==='loaded' && model.counts.total){
          const {confirmed,candidate,lead,conflict,partial,condition_pending}=model.counts;
          const needsReview=candidate+lead+conflict+partial;
          const coverage=ctx.coverageLimited || ctx.financeCoverageLimited;
          const uploadLocated=model.reviewCounts?.uploadLocated ?? 0;
          reviewResult.textContent=(coverage?'已核对可读取的资料，部分来源仍待补读。':'本轮资料已批量核对。')
            +' 已确认 '+confirmed+' 项，其中自动确认 '+(model.reviewCounts?.automaticConfirmed ?? 0)+' 项。'
            +' 仍待核对或仅有线索 '+needsReview+' 项（'+uploadLocated+' 项已定位上传原文），待判断是否需要 '+condition_pending+' 项。';
          reviewResult.hidden=false;
        }
      } catch (e) {if (d.open && revision === current) {autoPaused=true;displayError(e);}}
      finally {
        loading=false;if (d.open && revision === current) refreshButton.disabled = false;
        if(d.open && queuedRefresh){queuedRefresh=false;void load({showReview});}
      }
    }
    refreshButton.onclick = ()=>load({showReview:canBatchReview});
    function onFieldsChanged(options) {if(d.open && !uploading) {if(loading)queuedRefresh=true;else void load(options);}}
    refreshDialog=onFieldsChanged;
    updateKnowledge=renderKnowledge;
    function localCheck() {
      if(!d.open || document.hidden || loading || uploading || savingCondition || savingWeb)return;
      if(!sameIdentity(opened)) {stopMonitoring();invalidate();displayError(new Error('项目或研究轮次已切换，请关闭清单后重新打开。'));return;}
      if(webDraftDirty)return;
      if(!sameInputs(lastInputs,sourceInputs()) || ctx && context()!==ctx)void load({refresh:false});
    }
    async function remoteCheck() {
      localCheck();
      if(!d.open || document.hidden || loading || uploading || savingCondition || savingWeb || webDraftDirty || checking || autoPaused || !ctx || (!opened.token && !opened.legacy) || !sameIdentity(opened))return;
      const expected=ctx,current=revision;checking=true;
      try {
        const result=await read(opened.legacy?{view:'legacyVersion',projectId:expected.scope.projectId}:
          {view:'version',researchId:expected.scope.researchId,runId:expected.scope.runId});
        if(!d.open || revision!==current || context()!==expected || !sameIdentity(opened))return;
        if (opened.legacy) {
          verifiedLegacyScope(result,opened,{versionOnly:true,userId:expected.scope.userId});
          if (result.version!==expected.databaseVersion) await load();
        } else {
          checkResponseScope(result,expected.scope);
          if(result.version!==expected.databaseVersion || result.canEdit!==expected.canEdit)await load();
        }
      }catch(error){if(d.open && revision===current && context()===expected){invalidate();autoPaused=true;displayError(new Error('本次未能核对数据库的新版本，旧状态已隐藏。'+error.message+' 请点“'+refreshButton.textContent+'”。'));}}
      finally{checking=false;}
    }
    function onFocus(){void remoteCheck();}
    function onVisibility(){if(!document.hidden)void remoteCheck();}
    const localTimer=setInterval(localCheck,1000),remoteTimer=setInterval(()=>void remoteCheck(),15000);
    function stopMonitoring(){clearInterval(localTimer);clearInterval(remoteTimer);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onVisibility);}
    window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onVisibility);
    el('[data-upload]').onclick=()=>{if(context()===ctx && ctx?.canEdit)el('[data-files]').click();else render();};
    el('[data-files]').onchange=async e=>{
      const files=Array.from(e.target.files);e.target.value='';
      if (!files.length || uploading || context()!==ctx || !ctx?.canEdit) return;
      const notice=el('[data-upload-result]');notice.hidden=false;
      if(files.length>12 || files.reduce((sum,f)=>sum+f.size,0)>50*1024*1024){notice.textContent='请分批上传，每批最多 12 份、合计不超过 50MB。';return;}
      const ui=root.ResearchUI;let added=0,duplicate=0,reparsed=0;
      const failures=[];
      uploading=true;for(const k of ['close','refresh','upload'])el('[data-'+k+']').disabled=true;
      el('[data-layout]').inert=true;
      try{
        const token=ui.capture('file');
        for(const file of files){
          notice.textContent='正在解析和保存原件：'+file.name;
          await ui.guard(token);
          const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
          const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
          await ui.guard(token);
          const old=kbEntries.find(m=>m.sourceType==='project_upload' && m.fileName===file.name && m.materialRef?.researchId===token.researchId && m.materialRef?.runId===token.runId && m.contentHash===hash);
          if(old?.readCoverage?.status==='complete'){duplicate++;continue;}
          const {content,readCoverage}=await airParseProjectMaterial(file);await ui.guard(token);
          if(old){
            const previousLength=old.content?.length||0;
            if(!content || content.length<previousLength || readCoverage.status!=='complete' && content.length===previousLength){
              failures.push(file.name+' 这次未读出更多内容，保留已有版本');continue;
            }
            Object.assign(old,{content,readCoverage,parsedChars:content.length,truncated:readCoverage.reasonCodes.includes('text_limit'),originalCharacters:readCoverage.originalCharacters});
            ui.schedule();await ui.flush();reparsed++;continue;
          }
          try{
            const stored=await airStoreProjectOriginal(file);await ui.guard(token);
            if(!ui.accepts(token)||!stored.objectStored||stored.materialRef?.researchId!==token.researchId || stored.materialRef?.runId!==token.runId || stored.contentHash?.toLowerCase()!==hash) throw new Error('原件回执未能与本次文件和轮次对应，请重新核对。');
            kbEntries.push({...stored,fileName:file.name,title:file.name.replace(/\.[^.]+$/,''),content,readCoverage,sourceType:'project_upload',sizeBytes:file.size,parsedChars:content.length,uploadedAt:Date.now(),ruleIds:[]});
          }catch(error){await ui.guard(token);failures.push(file.name+' '+error.message);continue;}
          ui.schedule();await ui.flush();added++;
        }
        notice.textContent='已保存 '+added+' 份材料'+(reparsed?'，重新读取 '+reparsed+' 份':'')+(duplicate?'，已有相同原件 '+duplicate+' 份':'')+'。'+(failures.length?failures.join('；')+'。':'可逐节核对提取结果。');
      }catch(error){notice.textContent='本批已保存 '+added+' 份。未完成：'+error.message;}
      finally{uploading=false;el('[data-layout]').inert=false;for(const k of ['close','refresh','upload'])el('[data-'+k+']').disabled=false;if(d.open)await load();}
    };
    return load();
  }
  root.GaibaoSectionDataUI = Object.freeze({applicable,prepare,context,databaseContext,open,fieldsChanged,notify,mount,leave,publicSearchPlan});
})(globalThis);
