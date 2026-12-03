/* ============================================================
   aireport.js —— AI可研生成（对话式）· 第五大功能模块
   定位：用户一句话描述项目 → AI抽取信息 → 从历史案例库推荐~40个测算参数初值 →
   人工只确认7个关键参数 → 复用现有测算引擎+逐章生成逻辑，实时流式写入右侧报告预览 →
   复用现有导出/审查/存档

   设计红线（详见 实施方案.md）：
   - IRR等财务数字永远来自确定性引擎（RentCalc/SaleCalc/NRCalc），AI绝不直接给数字
   - 每个自动填入的参数都标来源与置信度，不做"看不出来路"的填空
   - 测算与生成阶段直接复用 calc.js / report.js 里已经跑通的逻辑，不重写
   ============================================================ */

const AI_TYPE_CN = { rent:"出租类（长期持有经营）", sale:"出售类（配售/出售为主）", gaibao:"中资产（非居改保/商业改造等）" };
const AI_GAIBAO_SCENARIO_CN = { housing_conversion:"非居改保、居改居等（住房改造）", commercial_renovation:"商业改造（自持改造）" };
function airBusinessScenario(){
  const value=(aiReportExtracted&&aiReportExtracted.businessScenario)||(typeof project!=="undefined"&&project&&project.businessScenario);
  return value==="commercial_renovation"?value:"housing_conversion";
}
const AI_DOMAIN_OF = { rent:"baozhang_xinjian", sale:"baozhang_xinjian", gaibao:"baozhang_gaibao" };
// 快速开始：不是范例句子，是"选类型"——点了只代表选中这个类型（用彩色标签记进对话里，
// 不冒充用户说过这句话），随后弹出的是空白信息表，要用户自己填真实项目信息，不会拿假数据直接开跑
const AI_CATEGORY_OPTIONS = [
  { key:"rent", label:"出租类（公租房/保租房）" },
  { key:"sale", label:"出售类（配售/出售）" },
  { key:"gaibao", label:"中资产（非居改保/商业改造等）" },
];

let aiReportChat = [];        // 对话记录 [{role, kind, content, id, ...}]
let aiReportMsgSeq = 0;
let aiReportBusy = false;     // 是否有请求在途，防止重复提交
let aiReportExtracted = null; // 阶段①抽取结果（可编辑，支持多轮口语修正）
let aiReportSuggested = null; // 阶段②推荐结果 {params, sources, keyFields}
let aiReportCalculationMode = 'full';
let aiReportFullCalcBusy = false;
let aiReportProgressMsg = null;  // 阶段⑤生成进度卡片的引用（原地更新，不重复插入消息）
let aiReportPendingTasks = null; // 尚未生成的子节任务队列，供"停止/继续生成"复用
let aiReportStopFlag = false;
let aiReportChatLoaded = false;  // 本次页面会话是否已尝试从云端恢复过
let aiReportHasDoc = false;      // 本轮是否已经有可预览的报告内容（生成开始过一次即为true）
let aiReportDocVisible = false;  // 报告预览面板当前是否展开（用户可关/开）
let aiReportDocZoom = 100;       // 网页预览缩放，不改变Word字号与正式正文
let aiReportChatCollapsed = false; // 收起左侧对话后让报告预览占满可用宽度
let aiReportOutlineCollapsed = false; // 章节导航可独立收起
let aiReportDocFullscreen = false; // 仅改变网页阅读方式，不改变报告内容
let aiReportPendingCalcChange = null; // AgentCore只生成预演，用户确认后才写入
let aiReportAgentRegistered = false;
let aiReportParamsConfirmed = false; // 只表示本次AI可研会话已通过人工确认；不得复用其他测算模块的全局calcParams
let aiReportMaterialTarget = null; // 当前项目材料上传要补到哪一条规则/哪个小节
let aiReportBatchFiles = []; // 批量材料解析后的待确认映射，不确认不写入项目资料
let aiReportBatchParseSeq = 0; // 晚到的旧批次不能替换当前待确认文件
let aiReportCanEnhanceLogic = false; // 仅控制管理员增强入口显示；真正发布仍由服务端校验密码
let aiReportLogicEnhanceState = null; // 当前逐项增强会话
let aiReportLocationCandidates = []; // 地图候选必须由用户确认，禁止默认取第一条
let aiReportLocationConfirmed = null; // {name,district,address,location,query}
let aiReportSiteSearches = []; // 最多6个分析点位的独立候选，任何一个都不默认选中
let aiReportSiteLocations = []; // 已人工确认的主/次点位；主点位同时写回旧字段保持兼容
let aiReportEntryContext = null; // 从项目库显式传入；只补旧会话空字段，不覆盖已有AI可研内容
let aiReportGenerationLockId = null; // 项目级生成锁；刷新/重复点击不得重复消耗模型
let aiReportImpactedProgress = null; // 项目逻辑批量同步的即时进度；不持久化，避免刷新后误报仍在生成
let aiReportStateRevision = 0; // AI会话保存序号；防止较慢的旧请求覆盖较新的完成状态
let aiReportStateSaveInFlight = Promise.resolve();
let aiReportCollapsedCards = {params:null,materials:null}; // null采用流程默认值；用户手动收起后按项目本地保存
let aiReportRestoreEpoch=0,aiReportRestoreLoading=false,aiReportRestoreError="";

function airCurrentStage(){
  const state={chat:aiReportChat,extracted:aiReportExtracted,suggested:aiReportSuggested,hasDoc:aiReportHasDoc,
    paramsConfirmed:aiReportParamsConfirmed,calcParams:aiReportSuggested&&aiReportParamsConfirmed&&calcParams||null,calcSummary:aiReportSuggested&&aiReportParamsConfirmed&&calcResult&&calcResult.summary||null};
  return window.ProjectWorkflow?ProjectWorkflow.aiReportStage(state):(calcParams&&calcResult?"calculated":aiReportSuggested?"suggested":aiReportExtracted?"info":"empty");
}
function airStageAtLeast(stage){
  const rank=window.ProjectWorkflow?ProjectWorkflow.aiReportStageRank:(s=>({empty:0,info:1,suggested:2,calculated:3,generating:4,paused:4,delivered:5}[s]||0));
  return rank(airCurrentStage())>=rank(stage);
}
function airLocalStateKey(){return window.ResearchUI?.active()?ResearchUI.localKey()+'_ai':'fs_aireport_state_'+(currentProjectId||'unsaved');}
let airLocalWriteQueue=Promise.resolve(),airLocalPendingCount=0;
function airSaveLocalState(state){if(window.ResearchUI?.active()){ResearchUI.schedule();return;}const key=airLocalStateKey(),value=state||airSerializableState();if(typeof indexedDB==='undefined'||typeof reportDraftStore!=='function'){try{localStorage.setItem(key,JSON.stringify(value));}catch(e){}return;}const snapshot=structuredClone(value);airLocalPendingCount++;airLocalWriteQueue=airLocalWriteQueue.catch(()=>false).then(()=>reportDraftStore('put','ai/'+key,snapshot)).then(()=>true,()=>false).finally(()=>{airLocalPendingCount--;});return airLocalWriteQueue;}
function airLoadLocalState(){try{const raw=localStorage.getItem(airLocalStateKey());return raw?JSON.parse(raw):null;}catch(e){return null;}}
async function airLoadDurableLocalState(){const old=airLoadLocalState();try{const value=await reportDraftStore('get','ai/'+airLocalStateKey());return Number(value?.savedAt)>Number(old?.savedAt||0)?value:old;}catch{return old;}}
if(window.addEventListener)window.addEventListener('beforeunload',event=>{if(airLocalPendingCount){event.preventDefault();event.returnValue='';}});
function airClearLocalState(){try{localStorage.removeItem(airLocalStateKey());}catch(e){}}

function airSwitchProjectSession(){
  aiReportCalculationMode='full';
  aiReportRestoreEpoch++;aiReportRestoreLoading=false;aiReportRestoreError="";
  aiReportStopFlag=true;aiReportChat=[];aiReportExtracted=null;aiReportSuggested=null;aiReportProgressMsg=null;aiReportPendingTasks=null;
  aiReportHasDoc=false;aiReportDocVisible=false;aiReportDocZoom=100;aiReportChatCollapsed=false;aiReportOutlineCollapsed=false;aiReportDocFullscreen=false;aiReportPendingCalcChange=null;aiReportBusy=false;aiReportChatLoaded=false;aiReportParamsConfirmed=false;aiReportMaterialTarget=null;aiReportBatchFiles=[];aiReportLogicEnhanceState=null;aiReportLocationCandidates=[];aiReportLocationConfirmed=null;aiReportSiteSearches=[];aiReportSiteLocations=[];aiReportCollapsedCards={params:null,materials:null};
  aiReportEntryContext=null;aiReportGenerationLockId=null;aiReportImpactedProgress=null;aiReportStateRevision=0;aiReportStateSaveInFlight=Promise.resolve();
}
function airSetProjectEntryContext(context){
  aiReportEntryContext=context&&typeof context==="object"?Object.assign({},context):null;
  if(aiReportChatLoaded&&window.ProjectWorkflow?.aiReportShouldSeedProject(aiReportEntryContext)){if(aiReportExtracted)airFillCurrentProjectGaps();else airSeedCurrentProject();}
}

function airDocPaneEmptyHtml(){
  return '<div class="air-doc-empty-tip">开始生成后，这里会逐节显示报告正文。</div>';
}

function renderAiReportModule(){
  const fieldVisibility=window.GaibaoSectionDataUI?.applicable()?'':'hidden';
  return '<div class="air-workbench">'
    +'<header class="air-workbench-header">'
    +'<div class="air-workbench-top"><h1>AI可研生成</h1>'
    +'<nav class="air-module-bar" aria-label="可研项目工具">'
    +'<button type="button" class="air-checklist-button" data-module="sectionData" '+fieldVisibility+'>项目指标清单</button>'
    +'<button type="button" data-module="materials">数据与材料</button>'
    +'<button type="button" id="airOpenDoc" data-module="report" aria-controls="airDocPane" aria-expanded="false">报告预览</button>'
    +'<details class="air-toolbar-menu" name="air-toolbar"><summary>项目工具</summary><div class="air-toolbar-popover air-project-tools">'
    +'<button type="button" data-module="project">项目信息</button><button type="button" data-module="fieldDatabase">项目数据库</button>'
    +'<button type="button" data-module="sources">所需数据来源</button><button type="button" data-module="search">联网搜索</button>'
    +'<button type="button" data-module="params">关键参数</button><button type="button" data-module="calculation">财务测算</button>'
    +'<button type="button" data-module="fieldFinance" '+fieldVisibility+'>字段带入财务</button><button type="button" data-module="map">项目地图</button>'
    +'<button type="button" data-module="logic">可研逻辑</button><button type="button" data-module="word">下载当前阶段 Word</button>'
    +'<button type="button" data-module="delivery">验收与运行保障</button></div></details>'
    +'<details class="air-toolbar-menu air-research-menu" name="air-toolbar"><summary>研究管理</summary>'
    +'<div class="air-toolbar-popover air-restart-row"><button type="button" class="btn ghost air-back-btn" id="airBackStepBtn">返回上一步</button><button type="button" class="btn ghost air-restart-btn" id="airRestartBtn">本项目重新开始</button></div></details>'
    +'</nav></div><div id="airRestoreStatus" role="status" aria-live="polite"></div></header>'
    +'<div class="air-shell solo">'
    +'<div class="air-chat-pane">'
    +'<div class="air-conversation-scroll" id="airConversationScroll"><div id="airChips"></div>'+airCalculationRouteHtml()+'<div id="airMsgs"></div></div>'
    +'<div class="air-composer">'
    +'<textarea id="airInput" class="air-textarea" rows="1" aria-label="输入项目描述或问题" placeholder="描述项目或继续提问（Enter发送，Shift+Enter换行）"></textarea>'
    +'<button class="btn" id="airSend">发送</button></div>'
    +'</div>'
    +'<div class="air-doc-pane empty" id="airDocPane">' + airDocPaneEmptyHtml() + '</div>'
    +'</div></div>';
}

/* 重新开始保留历史：新研究建立新轮次；旧可研先复制为独立研究，不清空正式项目。 */
function airRestartChat(){
  if(window.ResearchUI?.active())return ResearchUI.transition('restart').catch(e=>alert(e.message));
  if(window.ResearchUI)return ResearchUI.importLegacy().catch(e=>alert(e.message));
  alert('研究功能尚未加载，未清除任何内容。请刷新后重试。');
}
// 已有正文时，旧会话缺失“参数已确认”等阶段标记也不能重新开放采集/整篇生成。
function airGenerationFlowLocked(){
  return aiReportHasDoc||airReportGenerationStatus().generated>0;
}

/* 返回只撤销“流程确认状态”，不删除用户已经填写的信息、测算参数或已生成正文。
   重新进入下一步时会基于保留的数据重算/续写，因此比“重新开始”安全。 */
function airBackStep(){
  if(airGenerationFlowLocked()){alert("已有报告正文，生成向导已锁定。请使用上方独立工具查看资料、测算或修订报告。");return;}
  const stage=airCurrentStage(),prev=window.ProjectWorkflow&&ProjectWorkflow.previousAiReportStage?ProjectWorkflow.previousAiReportStage(stage):null;
  if(!prev){alert("当前已经是第一步，无需返回。");return;}
  if(["generating","paused","delivered"].includes(stage)){
    if(!confirm("返回测算确认步骤？正在生成的任务会暂停；已经生成的正文和测算结果都会保留。"))return;
    aiReportStopFlag=true;aiReportHasDoc=false;
    aiReportChat=aiReportChat.filter(m=>!["genProgress","deliver","materialCheck"].includes(m.kind));
    aiReportPendingTasks=null;aiReportProgressMsg=null;airSetDocVisible(false);
  }else if(stage==="calculated"){
    aiReportParamsConfirmed=false;
    aiReportChat=aiReportChat.filter(m=>!["genConfirm","materialCheck","calcPreview"].includes(m.kind));
  }else if(stage==="suggested"){
    aiReportSuggested=null;aiReportParamsConfirmed=false;
    aiReportChat=aiReportChat.filter(m=>!["confirmCard","genConfirm","materialCheck","calcPreview"].includes(m.kind));
  }else if(stage==="info"){
    aiReportLocationCandidates=[];aiReportLocationConfirmed=null;aiReportSiteSearches=[];aiReportSiteLocations=[];
    aiReportChat=aiReportChat.filter(m=>!["locationCard","locationResult"].includes(m.kind));
  }
  airRepairFlowCards();renderAiReportMsgs();airSaveState();
}

function bindAiReportEvents(){
  window.ResearchUI?.mountActions();
  window.ResearchUI?.resumeAction();
  const s = id=>document.getElementById(id);
  if(s("airRestartBtn")) s("airRestartBtn").onclick = airRestartChat;
  if(s("airBackStepBtn")){s("airBackStepBtn").onclick = airBackStep;s("airBackStepBtn").disabled=airGenerationFlowLocked()||!(window.ProjectWorkflow&&ProjectWorkflow.previousAiReportStage(airCurrentStage()));}
  if(s("airSend")) s("airSend").onclick = aiReportSend;
  const toolbar=document.querySelector(".air-workbench-header");
  if(toolbar&&!toolbar.__airBound){
    toolbar.__airBound=true;
    toolbar.onclick=event=>{
      const button=event.target.closest(".air-module-bar [data-module]");
      if(!button||button.disabled)return;
      const menu=button.closest("details");
      if(menu){menu.open=false;menu.querySelector("summary").focus({preventScroll:true});}
      airOpenIndependentModule(button.dataset.module).catch(error=>alert("打开项目工具失败："+error.message));
    };
    toolbar.onkeydown=event=>{
      const menu=event.target.closest("details[open]");
      if(event.key==="Escape"&&menu){menu.open=false;menu.querySelector("summary").focus();}
    };
    toolbar.onfocusout=event=>{
      const menu=event.target.closest("details[open]");
      if(menu&&event.relatedTarget&&!menu.contains(event.relatedTarget))menu.open=false;
    };
  }
  if(s("airInput")){
    const inp = s("airInput");
    inp.addEventListener("keydown", e=>{ if(e.key==="Enter" && !e.shiftKey){ e.preventDefault(); aiReportSend(); } });
    inp.addEventListener("input", ()=>airAutosize(inp));
  }
  const docPane = s("airDocPane");
  if(docPane && !docPane.__airBound){
    docPane.__airBound = true;
    // 事件委托绑定在常驻的面板容器上，innerHTML整体刷新也不会失效，不用每次重绑
    docPane.addEventListener("click", e=>{
      const retry = e.target.closest(".air-retry-btn");
      if(retry){ airRetrySection(retry.dataset.cn, +retry.dataset.si); return; }
      const rewrite=e.target.closest(".air-section-rewrite");
      if(rewrite){airRewriteSection(rewrite.dataset.cn,+rewrite.dataset.si,rewrite);return;}
      const revise=e.target.closest(".air-section-revise");
      if(revise){airOpenRevisionModal(revise.dataset.cn,+revise.dataset.si,"");return;}
      const candidatePreview=e.target.closest(".air-candidate-preview-toggle");
      if(candidatePreview){
        airToggleCandidatePreview(candidatePreview.dataset.cn,+candidatePreview.dataset.si,candidatePreview.dataset.expanded==='true');return;
      }
      const accept=e.target.closest(".air-candidate-accept");
      if(accept){airResolveRevision(accept.dataset.cn,+accept.dataset.si,"accept");return;}
      const adopt=e.target.closest(".air-candidate-adopt");
      if(adopt){airResolveRevision(adopt.dataset.cn,+adopt.dataset.si,"adopt");return;}
      const reject=e.target.closest(".air-candidate-reject");
      if(reject){airResolveRevision(reject.dataset.cn,+reject.dataset.si,"reject");return;}
      if(e.target.closest(".air-doc-accept-candidates")){airAcceptAllCandidates();return;}
      if(e.target.closest('.air-length-fill')){airFillLengthGaps();return;}
      const candidateIssue=e.target.closest('.air-candidate-issue-locate');
      if(candidateIssue){airLocateCandidateIssue(candidateIssue.dataset.cn,+candidateIssue.dataset.si);return;}
      if(e.target.closest(".air-doc-keep-original")){airOpenKeepOriginal();return;}
      const undo=e.target.closest(".air-section-undo");
      if(undo){airResolveRevision(undo.dataset.cn,+undo.dataset.si,"undo");return;}
      const selectionEdit=e.target.closest(".air-selection-edit");
      if(selectionEdit&&aiReportSelectionState){
        const st=aiReportSelectionState;airHideSelectionAction();airOpenRevisionModal(st.cn,st.si,st.text);return;
      }
      const sectionData=e.target.closest('[data-section-data-id]');
      if(sectionData){window.GaibaoSectionDataUI?.open({sectionId:sectionData.dataset.sectionDataId,stage:sectionData.dataset.sectionDataStage||'review'});return;}
      const upload=e.target.closest(".air-material-upload");
      if(upload){airOpenMaterialUpload(upload);return;}
      const web=e.target.closest(".air-web-search");
      if(web){window.WebResearch?.searchFromButton(web,()=>{airApplyDocMaterialStatuses();airSaveState();}).catch(error=>alert(error.message));return;}
      const enhance=e.target.closest(".air-section-enhance");
      if(enhance){airOpenSectionLogicEnhancement(enhance.dataset.cn,+enhance.dataset.si);return;}
      const logicEdit=e.target.closest(".air-section-logic-edit");
      if(logicEdit){
        e.preventDefault();e.stopPropagation();
        void airOpenSectionLogicEditor(logicEdit.dataset.cn,+logicEdit.dataset.si).catch(error=>alert("打开本节生成逻辑失败："+error.message));
        return;
      }
      if(e.target.closest(".air-doc-report-logic")){void airOpenWholeReportLogicEditor();return;}
      if(e.target.closest(".air-doc-delivery")){void globalThis.ReportDeliveryUI?.open();return;}
      if(e.target.closest(".air-doc-update-impacted")){airOpenCandidateScope();return;}
      const refine=e.target.closest(".air-refine-requirement");
      if(refine){
        let requirement=null;try{requirement=JSON.parse(decodeURIComponent(refine.dataset.requirementSchema||"null"));}catch(error){}
        if(requirement)window.WebResearch?.openRequirementRefinement(requirement,()=>{airApplyDocMaterialStatuses();airSaveState();});
        return;
      }
      const chatToggle=e.target.closest(".air-doc-chat-toggle");
      if(chatToggle){aiReportChatCollapsed=!aiReportChatCollapsed;airApplyDocViewState();return;}
      const outlineToggle=e.target.closest(".air-doc-outline-toggle");
      if(outlineToggle){aiReportOutlineCollapsed=!aiReportOutlineCollapsed;airApplyDocViewState();return;}
      if(e.target.closest(".air-doc-zoom-out")){aiReportDocZoom=Math.max(70,aiReportDocZoom-10);airApplyDocViewState();return;}
      if(e.target.closest(".air-doc-zoom-in")){aiReportDocZoom=Math.min(160,aiReportDocZoom+10);airApplyDocViewState();return;}
      if(e.target.closest(".air-doc-zoom-reset")){aiReportDocZoom=100;airApplyDocViewState();return;}
      const download=e.target.closest('.air-doc-download');
      if(download){exportWord({versionId:download.dataset.reportVersionId||null,button:download});return;}
      if(e.target.closest(".air-doc-fullscreen")){aiReportDocFullscreen=!aiReportDocFullscreen;airApplyDocViewState();return;}
      if(e.target.closest(".air-doc-current-draft")){airRestoreDocPaneIfNeeded();return;}
      const close = e.target.closest(".air-doc-close");
      if(close){ airSetDocVisible(false); return; }
      const chip = e.target.closest(".air-doc-outline .chip");
      if(chip) airScrollToChapter(chip.dataset.cn);
    });
    docPane.addEventListener("mouseup",airHandleTextSelection);
    docPane.addEventListener("scroll",airHideSelectionAction,true);
    docPane.addEventListener("change",airHandleDocPaneChange);
  }
  renderAiReportMsgs();
  airCheckAdminLogicCapability();
  airRenderDocToggle();
  airLoadState();
  airRenderRestoreStatus();
  airRestoreDocPaneIfNeeded();
}
function airHandleDocPaneChange(e){
  if(e.target&&e.target.id==="airDocMaterialFile"){airHandleMaterialFiles([...e.target.files]);return;}
  const selector=e.target&&e.target.closest&&e.target.closest(".air-doc-version-select");
  if(selector){if(selector.value==="current")airRestoreDocPaneIfNeeded();else airOpenReportVersionById(selector.value);}
}

async function airOpenIndependentModule(module){
  if(aiReportRestoreLoading)return alert("正在恢复当前项目工具，请稍候。");
  if(airHydrateCurrentWorkspace())renderAiReportMsgs();
  if(module==="fieldDatabase")return FeasibilityFieldsUI.open();
  if(module==="sectionData")return window.GaibaoSectionDataUI?.open();
  if(module==="fieldFinance")return window.GaibaoFieldFinanceUI?.open();
  if(module==="delivery")return window.ReportDeliveryUI?.open();
  if(window.ProjectWorkflow?.touchModule)ProjectWorkflow.touchModule(projectWorkflow,module,{reason:"打开独立模块",value:{projectId:typeof currentProjectId!=="undefined"?currentProjectId:null}});
  if(module==="word")return exportWord();
  if(module==="report"){
    const pane=document.getElementById("airDocPane");
    if(pane?.querySelector(".air-doc-head"))airSetDocVisible(true);
    else if(chapters.some(c=>c.sections.some(s=>s.content||s.editedHtml)))airBuildDocPane();
    else return alert("当前还没有已生成正文。完成任一小节后，即可在这里查看预览。");
    if(window.matchMedia?.("(max-width:1080px)").matches)pane?.scrollIntoView({block:"start"});
    return;
  }
  if(module==="logic")return airOpenLogicModule();
  if(module==="projectEdit")return airOpenProjectInfoEditor();
  if(module==="map"){
    if(typeof openProjectCityMap!=="function")return alert("地图组件尚未加载，请刷新后重试。");
    const sites=aiReportSiteLocations.length?aiReportSiteLocations:project.analysisSites||[];
    const primary=sites.find(site=>site.role==="primary"&&site.confirmed&&site.location)||sites.find(site=>site.confirmed&&site.location);
    const coordinate=primary?.location||project.poiLoc||"";
    const point=String(coordinate).split(',').map(Number);
    if(point.length!==2||!point.every(Number.isFinite)||Math.abs(point[0])>180||Math.abs(point[1])>90)return alert("当前项目没有有效的已确认地图坐标。请先在地图中搜索并人工确认点位；不会按文字地址猜测标记。");
    return openProjectCityMap({name:primary?.projectName||primary?.name||project.poiLocLabel||project.name,location:coordinate});
  }
  if(module==="search"){
    if(!airFocusExistingMessage("materialCheck")){await airCheckWholeReportMaterials();renderAiReportMsgs();airFocusExistingMessage("materialCheck");}
    // 只定位入口，不因打开模块自动发起付费检索。
    const search=document.getElementById("airBatchWebSearch");if(search){search.scrollIntoView({behavior:"smooth",block:"center"});search.focus();}return;
  }
  if(module==="materials"||module==="sources"){
    if(airFocusExistingMessage("materialCheck"))return;
    await airCheckWholeReportMaterials();renderAiReportMsgs();airFocusExistingMessage("materialCheck");return;
  }
  if(module==="params"||module==="calculation"){
    if(calcParams&&calcResult)return airOpenCalcDetails();
    if(airFocusExistingMessage("confirmCard"))return;
    if(aiReportSuggested&&!aiReportChat.some(m=>m.kind==="confirmCard"))aiReportChat.push({id:"module_params_"+Date.now(),role:"assistant",kind:"confirmCard",content:""});
    renderAiReportMsgs();if(!airFocusExistingMessage("confirmCard"))alert(calcParams?"当前项目的测算参数已保留，但重算未成功。请从财务测算页面核对输入；不会使用其他项目的结果。":"当前项目尚无已保存的测算参数。请先补充项目信息并确认参数，再进行测算。");return;
  }
  if(module==="project"){
    if(airFocusExistingMessage("infoCard"))return;
    if(aiReportExtracted&&!aiReportChat.some(m=>m.kind==="infoCard"))aiReportChat.push({id:"module_project_"+Date.now(),role:"assistant",kind:"infoCard",content:""});
    renderAiReportMsgs();if(!airFocusExistingMessage("infoCard"))alert("当前尚未选择项目类型，请先选择出租、出售或非居改保，再填写项目信息。");return;
  }
}

function airOpenProjectInfoEditor(){
  if(typeof projectCanEdit==="function"&&!projectCanEdit())return alert("当前项目为只读状态，不能修改项目资料。");
  document.getElementById("airProjectInfoEditor")?.remove();
  const value=aiReportExtracted||{},sites=airAnalysisSites(value);
  const modal=document.createElement("div");modal.id="airProjectInfoEditor";modal.className="air-modal-overlay";
  modal.innerHTML='<div class="air-modal-card" style="max-width:720px"><div class="air-modal-head"><div><b>修改项目信息</b><span>只更新项目资料，不重新运行已锁定的整篇生成；既有正文需按小节复核修订。</span></div><button type="button" class="air-editor-close" aria-label="关闭">×</button></div><div style="display:grid;gap:12px;max-height:60vh;overflow:auto"><label>项目名称<input id="airEditProjectName" value="'+escapeHtml(value.projectName||project.name||"")+'"></label><label>建设/委托单位<input id="airEditProjectOwner" value="'+escapeHtml(value.owner||project.owner||"")+'"></label><label>项目概况<textarea id="airEditProjectDesc" rows="5">'+escapeHtml(value.desc||project.desc||"")+'</textarea></label><div><b>点位与地址</b><div>'+sites.map(site=>'<div>'+escapeHtml((site.role==="primary"?'主项目':'次项目')+'｜'+(site.name||'未命名')+'｜'+(site.address||site.query||'未填写'))+'</div>').join('')+'</div><small>已确认的地图坐标不在此改写，避免地址与坐标错位。可在项目地图中独立搜索并核对。</small></div></div><div class="air-modal-actions"><button type="button" class="btn ghost air-editor-close">取消</button><button type="button" class="btn" id="airSaveProjectInfo">保存资料</button></div></div>';
  document.body.append(modal);
  modal.querySelectorAll('.air-editor-close').forEach(button=>button.onclick=()=>modal.remove());
  modal.querySelector('#airSaveProjectInfo').onclick=()=>{
    const name=modal.querySelector('#airEditProjectName').value.trim(),owner=modal.querySelector('#airEditProjectOwner').value.trim(),desc=modal.querySelector('#airEditProjectDesc').value.trim();
    if(!name)return alert('请填写项目名称。');
    aiReportExtracted=Object.assign({},aiReportExtracted||{},{projectName:name,owner,desc});
    project.name=name;project.owner=owner;project.desc=desc;
    saveDraft();airSaveState();modal.remove();renderAiReportMsgs();
  };
}

function airFocusExistingMessage(kind){
  if(!aiReportChat.some(message=>message.kind===kind))return false;
  const message=document.querySelector('#airMsgs [data-air-msg-kind="'+kind+'"]');
  if(!message)return false;
  aiReportChatCollapsed=false;airApplyDocViewState();
  message.querySelectorAll("details.air-persistent-card").forEach(card=>{card.open=true;});
  message.scrollIntoView({behavior:"smooth",block:"center"});
  return true;
}

async function airOpenLogicModule(){
  if(chapters.some(c=>c.sections.some(s=>s.content||s.editedHtml)))return airOpenWholeReportLogicEditor();
  const type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",scenario=airBusinessScenario();await ReportLogicCore.load(type);
  const set=ReportLogicCore.current(type),rules=(set?.data?.rules||[]).filter(rule=>!scenario||!rule.scenarios?.length||rule.scenarios.includes(scenario)).map(rule=>Object.assign({},rule,scenario&&rule.scenarioVariants?.[scenario]||{}));
  document.getElementById("airLogicModuleModal")?.remove();
  document.body.insertAdjacentHTML("beforeend",'<div class="air-modal-overlay" id="airLogicModuleModal"><div class="air-modal-card" style="max-width:900px"><div class="air-modal-head"><div><b>可研逻辑独立模块 · v'+(set?.version||0)+'</b><span>共'+rules.length+'项；这里只展示生成方法，不重复展示冗长参考来源。修改某一小节并采纳后，会替换对应规则而不影响其他规则。</span></div><button type="button" class="air-modal-close">×</button></div><div style="max-height:65vh;overflow:auto">'+reportGlobalRequirementsHtml()+rules.map(rule=>'<div class="rpt-logic-note"><b>第'+rule.sourceNo+'项 · '+escapeHtml(rule.chapter+'｜'+(rule.displayTitle||rule.section))+'</b><div>'+escapeHtml(rule.writingLogic||"按小节标题规范撰写").replace(/\n/g,"<br>")+(rule.outputForm?'<br><b>输出：</b>'+escapeHtml(rule.outputForm):'')+'</div></div>').join("")+'</div><div class="air-modal-actions"><button type="button" class="btn air-modal-close">关闭</button></div></div></div>');
  document.querySelectorAll("#airLogicModuleModal .air-modal-close").forEach(button=>button.onclick=()=>document.getElementById("airLogicModuleModal")?.remove());
}

/* 报告预览面板：只在真正开始生成时才弹出来（不然一开始聊天区就被挤窄了），
   之后可在预览右上角收起，再用顶部工具栏打开。 */
function airSetDocVisible(v){
  aiReportDocVisible = v;
  const shell = document.querySelector(".air-shell");
  if(shell) shell.classList.toggle("solo", !v);
  if(!v)aiReportDocFullscreen=false;
  airApplyDocViewState();
  airRenderDocToggle();
}
function airApplyDocViewState(){
  const shell=document.querySelector(".air-shell"),pane=document.getElementById("airDocPane");
  if(shell)shell.classList.toggle("chat-collapsed",aiReportChatCollapsed&&aiReportDocVisible);
  if(!pane)return;
  pane.classList.toggle("outline-collapsed",aiReportOutlineCollapsed);
  pane.classList.toggle("fullscreen",aiReportDocFullscreen);
  pane.style.setProperty("--air-doc-zoom",String(aiReportDocZoom/100));
  const zoom=pane.querySelector(".air-doc-zoom-value");if(zoom)zoom.textContent=aiReportDocZoom+"%";
  const chat=pane.querySelector(".air-doc-chat-toggle");if(chat)chat.textContent=aiReportChatCollapsed?"展开对话":"收起对话";
  const outline=pane.querySelector(".air-doc-outline-toggle");if(outline)outline.textContent=aiReportOutlineCollapsed?"展开章节":"收起章节";
  const full=pane.querySelector(".air-doc-fullscreen");if(full)full.textContent=aiReportDocFullscreen?"退出全屏":"全屏阅读";
}
function airRenderDocToggle(){
  document.getElementById("airOpenDoc")?.setAttribute("aria-expanded",String(aiReportDocVisible));
}

function airAutosize(el){
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 140) + "px";
}

function airPush(msg){
  if(msg.id==null) msg.id = ++aiReportMsgSeq;
  aiReportChat.push(msg);
  const dataStage={materialResult:'materials',infoCard:'materials',calcResult:'finance',materialCheck:'review',genProgress:'generation',deliver:'generation'}[msg.kind];
  if(dataStage)window.GaibaoSectionDataWorkflow?.notify(dataStage,'updated','当前步骤的数据状态已更新。');
  renderAiReportMsgs();
  const scroll=document.getElementById("airConversationScroll");
  if(scroll)scroll.scrollTop=scroll.scrollHeight;
  return msg;
}
function airPushLoading(label){
  return airPush({role:"assistant", kind:"loading", content:label});
}
function airResolve(msg, patch){
  Object.assign(msg, patch);
  renderAiReportMsgs();
}
function airRemoveMsg(msg){
  aiReportChat = aiReportChat.filter(x=>x!==msg);
  renderAiReportMsgs();
}
function airSetBusy(b){
  aiReportBusy = b;
  const btn=document.getElementById("airSend"); if(btn) btn.disabled=b;
  const inp=document.getElementById("airInput"); if(inp) inp.disabled=b;
}

/* ================= 阶段① 采集：一句话 → 抽取信息卡片；再说一句 → 当作修正合并进已有信息 ================= */
async function aiReportSend(){
  if(aiReportBusy||aiReportRestoreLoading) return;
  const inp = document.getElementById("airInput");
  const text = (inp.value||"").trim();
  if(!text) return;
  if(!currentProjectId&&!window.ResearchUI?.active()){currentProjectId=genProjectId();rememberActiveProjectId(currentProjectId);}
  inp.value = ""; airAutosize(inp);
  airPush({role:"user", kind:"text", content:text});
  const direct=window.ProjectWorkflow&&ProjectWorkflow.aiReportDirectAction(text);
  if(aiReportHasDoc&&direct==="review"){
    airPush({role:"assistant",kind:"text",content:"好的，正在带你进入「复核与签发」。你可以在那里查看待同步、人工锁定、AI修改差异以及报告版本。"});
    airSaveState();setTimeout(()=>airDeliverAction("review"),180);return;
  }
  airSetBusy(true);
  if(aiReportHasDoc || (calcParams&&calcResult)) await airRunAgent(text);
  else await airRunExtract(text);
  airSetBusy(false);
}

async function airResearchRequest(options,chain){
  if(!window.ResearchUI?.active())return fetch('/api/aireport',options);
  const token=ResearchUI.capture(chain),body=JSON.parse(options.body||'{}');
  const response=await fetch('/api/aireport',{...options,body:JSON.stringify({...body,research:token})});
  await ResearchUI.guard(token);return response;
}
async function airRunExtract(text){
  const isCorrection = !!aiReportExtracted;
  const loading = airPushLoading(isCorrection? "正在理解你的补充/修正…" : "正在理解项目信息…");
  try{
    const r = await airResearchRequest({method:"POST",
      headers: Object.assign({"Content-Type":"application/json"}, authHeaders()),
      body: JSON.stringify({action:"extract", text, previous: aiReportExtracted||undefined})},'chat');
    const d = await r.json();
    if(!d.ok){
      airResolve(loading, {kind:"text", content:"没能理解这段描述："+(d.error||"未知错误")+"\n可以换个说法，或直接说明：地块所在区域/街道、做出租还是出售/改造、大概哪年开工。",
        retry:{type:"extract", text}});
      return;
    }
    if(isCorrection){
      // 只用AI这次明确给出的非空字段覆盖，其余保留原值——不会因为这句话没提到某字段就把它清空
      Object.keys(d.data).forEach(k=>{
        if(k==="missing") return;
        if(d.data[k]!=null && d.data[k]!=="") aiReportExtracted[k]=d.data[k];
      });
      aiReportExtracted.__manual = false;   // AI已经帮着填过了，信息卡不再是"从零手填"的框架
      airResolve(loading, {kind:"text", content:"已根据你的补充更新了上面的信息卡。"});
    }else{
      aiReportExtracted = Object.assign({ projectName:"", location:"", calcType:null, businessScenario:null, landArea:null, landPrice:null, startYear:null, owner:"", landNature:"", desc:text }, d.data);
      if(!aiReportExtracted.projectName) aiReportExtracted.projectName = (aiReportExtracted.location||"") + "项目";
      aiReportExtracted.analysisSites=airAnalysisSites(aiReportExtracted);
      airResolve(loading, {kind:"infoCard"});
    }
    project.name=aiReportExtracted.projectName||project.name||"AI可研未命名项目";project.location=aiReportExtracted.location||project.location||"";project.analysisSites=airAnalysisSites(aiReportExtracted);project.businessScenario=aiReportExtracted.businessScenario||"";
    saveDraft();airSaveState();
  }catch(e){
    airResolve(loading, {kind:"text", content:"网络异常，信息抽取失败："+e.message, retry:{type:"extract", text}});
  }
}

function airAnalysisSites(value){
  const v=value||aiReportExtracted||{},fallback={name:v.projectName||"",location:v.location||"",role:"primary"};
  return window.ProjectWorkflow?ProjectWorkflow.normalizeAnalysisSites(v.analysisSites,fallback):[Object.assign({id:"site-1",address:fallback.location},fallback)];
}
function airSiteRowsHtml(v){
  return airAnalysisSites(v).map((site,index)=>'<div class="air-site-row" data-site-index="'+index+'">'
    +'<label class="air-site-role"><input type="radio" name="airSitePrimary" value="'+index+'" '+(site.role==="primary"?'checked':'')+'> '+(site.role==="primary"?'主项目':'设为主项目')+'</label>'
    +'<input class="air-site-name" value="'+escapeHtml(site.name||'')+'" placeholder="点位/子项目名称">'
    +'<input class="air-site-address" value="'+escapeHtml(site.address||'')+'" placeholder="城市＋区＋街道＋社区/道路/门牌">'
    +(index?'<button type="button" class="btn ghost air-site-remove" data-site-remove="'+index+'">删除</button>':'<span class="air-site-required">必填</span>')
    +'</div>').join('');
}
function airReadSiteRows(){
  return Array.from(document.querySelectorAll('.air-site-row')).map((row,index)=>({id:(airAnalysisSites()[index]||{}).id||('site-'+(index+1)),name:String(row.querySelector('.air-site-name')?.value||'').trim(),address:String(row.querySelector('.air-site-address')?.value||'').trim(),role:row.querySelector('input[name="airSitePrimary"]')?.checked?'primary':'secondary'}));
}
function airCaptureInfoCard(){
  const g=id=>document.getElementById(id);if(!g('air_name'))return;
  aiReportExtracted=Object.assign({},aiReportExtracted,{projectName:g('air_name').value.trim(),analysisSites:airReadSiteRows(),calcType:g('air_ctype').value,businessScenario:g('air_business_scenario')?.value||'',owner:g('air_owner').value.trim(),landArea:g('air_landarea').value?parseFloat(g('air_landarea').value):null,startYear:g('air_startyear').value?parseInt(g('air_startyear').value):null,landNature:g('air_landnature').value.trim(),desc:g('air_desc').value});
}

function airInfoCardHtml(){
  const v = aiReportExtracted || {};
  const siteCount=airAnalysisSites(v).length;
  if(airGenerationFlowLocked()){
    const fields=[["报告/批次名称",v.projectName||project.name],["测算类型",AI_TYPE_CN[v.calcType]||v.calcType],["改造业务场景",v.calcType==="gaibao"?(AI_GAIBAO_SCENARIO_CN[v.businessScenario]||"未记录"):null],["建设/委托单位",v.owner||project.owner],["用地面积",v.landArea==null?null:v.landArea+" ㎡"],["开工/建设起始年",v.startYear],["土地性质",v.landNature],["项目概况",v.desc]].filter(([,value])=>value!=null&&String(value).trim());
    const sites=airAnalysisSites(v).map((site,index)=>'<div class="air-completed-location-row"><span><b>'+(site.role==='primary'?'主项目':'次项目')+'｜'+escapeHtml(site.name||'点位'+(index+1))+'</b><small>'+escapeHtml(site.address||site.query||'地址未记录')+'</small></span></div>').join('');
    return '<div class="air-card air-step-done"><b>✓ 项目信息（生成时资料回顾）</b><div class="air-other-param-list" style="margin-top:8px;">'+fields.map(([label,value])=>'<div class="air-other-param-row"><span>'+escapeHtml(label)+'</span><span>'+escapeHtml(String(value))+'</span></div>').join('')+'</div>'+(sites?'<div style="margin-top:8px;">'+sites+'</div>':'')+'<small>本卡只读；修改项目资料请使用上方“项目信息”独立入口。</small></div>';
  }
  if(airStageAtLeast("suggested")) return '<div class="air-card air-step-done"><b>✓ 项目信息已确认</b><span>'+escapeHtml(v.projectName||"未命名项目")+'｜'+siteCount+'个分析点位｜主项目：'+escapeHtml((airAnalysisSites(v).find(x=>x.role==='primary')||{}).name||v.location||"")+'｜'+escapeHtml(v.calcType==="gaibao"?(AI_GAIBAO_SCENARIO_CN[v.businessScenario]||"改造场景待确认"):(AI_TYPE_CN[v.calcType]||""))+'</span></div>';
  if(aiReportChat.some(m=>m.kind==="locationCard"))return '<div class="air-card air-step-done"><b>✓ 核心信息已填写，等待逐个确认地图位置</b><span>'+escapeHtml(v.projectName||"未命名项目")+'｜共'+siteCount+'个点位。请在下方为各点位选择真实候选，系统不会自动套用第一条结果。</span></div>';
  const opt = (val,label)=>'<option value="'+val+'" '+(v.calcType===val?"selected":"")+'>'+label+'</option>';
  const introText = v.__manual
    ? "请填写项目核心信息（都是真实信息，不是AI猜的）："
    : "AI已抽取以下信息，请核对/补充后继续（拿不准的字段AI没有瞎猜，需要你手动填）：";
  const btnLabel = v.__manual ? "信息填写完毕，生成参数建议 →" : "信息确认无误，生成参数建议 →";
  const hint = v.__manual ? "" : '<span style="font-size:11px; color:var(--ink-faint,#8A97A8);">信息不对？直接在下方输入框说一句就行，比如"不对，是2026年开工"</span>';
  return '<div class="air-card">'
    +(airMaterialExtractionNeedsRetry(v)?'<div class="air-location-tip"><b>已保存材料，等待重新AI提取</b><span>这是接口恢复前留下的降级草稿。系统会自动用已保存材料重试；你也可以立即手动触发，不需要重新上传文件。</span><button type="button" class="btn ghost" id="airRetryMaterialExtraction">重新用公网DeepSeek提取</button></div>':'')
    +'<div style="font-size:12.5px; color:var(--ink-soft); margin-bottom:8px;">'+introText+'</div>'
    +'<div><label>报告/批次名称</label><input id="air_name" type="text" value="'+escapeHtml(v.projectName||"")+'"><small class="air-field-help">例如“市税务局6处非居改保项目”。具体点位在下方分别填写。</small></div>'
    +'<div class="air-sites-box"><div class="air-sites-head"><span><b>批量分析点位（1—6个）</b><small>地图将逐个检索；请选择一个影响最大的主项目。主项目精写，其他项目合并压缩。</small></span><button type="button" class="btn ghost" id="airAddSite" '+(airAnalysisSites(v).length>=6?'disabled':'')+'>＋增加点位</button></div>'
    +'<div id="airSiteRows">'+airSiteRowsHtml(v)+'</div></div>'
    +'<div class="grid2">'
    +'<div><label>测算类型</label><select id="air_ctype"><option value="">请选择…</option>'
      + opt("rent","出租类（公租房/保租房）") + opt("sale","出售类（配售/出售）") + opt("gaibao","改造项目") + '</select></div>'
    +'<div><label>建设/委托单位（选填）</label><input id="air_owner" type="text" value="'+escapeHtml(v.owner||"")+'"></div>'
    +'</div><div class="grid2" id="air_gaibao_scenario_row" style="'+(v.calcType==="gaibao"?'':'display:none;')+'">'
    +'<div><label>改造业务场景（必选）</label><select id="air_business_scenario"><option value="">请选择…</option><option value="housing_conversion" '+(v.businessScenario==="housing_conversion"?'selected':'')+'>非居改保、居改居等（住房改造）</option><option value="commercial_renovation" '+(v.businessScenario==="commercial_renovation"?'selected':'')+'>商业改造（自持改造）</option></select><small class="air-field-help">系统将据此自动选择对应的市场分析、定位、改造、运营与财务逻辑，两套逻辑不会混用。</small></div><div></div>'
    +'</div><div class="grid2">'
    +'<div><label>用地面积（㎡，选填）</label><input id="air_landarea" type="number" value="'+(v.landArea!=null?v.landArea:"")+'"></div>'
    +'<div><label>开工/建设起始年（选填）</label><input id="air_startyear" type="number" value="'+(v.startYear!=null?v.startYear:"")+'"></div>'
    +'</div><div class="grid2">'
    +'<div><label>土地性质（选填，如：出让/划拨、居住用地等）</label><input id="air_landnature" type="text" value="'+escapeHtml(v.landNature||"")+'"></div>'
    +'<div></div>'
    +'</div>'
    +'<div style="margin-top:8px;"><label>项目概况</label><textarea id="air_desc" style="min-height:56px;" placeholder="简单描述一下项目情况（选填）">'+escapeHtml(v.desc||"")+'</textarea></div>'
    +'<div style="margin-top:10px; display:flex; align-items:center; gap:14px; flex-wrap:wrap;">'
    +'<button class="btn" id="airConfirmInfo">'+btnLabel+'</button>'
    + hint
    +'</div></div>';
}

async function aiReportConfirmInfo(){
  if(airGenerationFlowLocked())return;
  if(aiReportBusy) return;
  const g = id=>document.getElementById(id);
  const calcType = g("air_ctype").value;
  if(!calcType){ alert("请先选择测算类型（出租类/出售类/中资产）"); return; }
  const name = g("air_name").value.trim(),sites=airReadSiteRows();
  if(!name){alert("请填写报告/批次名称");return;}
  if(!sites.length||sites.some(x=>!x.name||!x.address)){alert("请完整填写每个点位的名称和建设地点");return;}
  if(!sites.some(x=>x.role==="primary")){alert("请指定一个影响最大的主项目");return;}
  const primary=sites.find(x=>x.role==="primary")||sites[0],loc=primary.address;
  const businessScenario=calcType==="gaibao"?g("air_business_scenario").value:"";
  if(calcType==="gaibao"&&!businessScenario){alert("请选择‘非居改保、居改居等（住房改造）’或‘商业改造（自持改造）’，系统才能加载正确逻辑");return;}
  aiReportExtracted = Object.assign({}, aiReportExtracted, {
    projectName: name,
    location: loc,
    analysisSites: sites,
    calcType,
    businessScenario,
    owner: g("air_owner").value.trim(),
    landArea: g("air_landarea").value? parseFloat(g("air_landarea").value): null,
    startYear: g("air_startyear").value? parseInt(g("air_startyear").value): null,
    landNature: g("air_landnature").value.trim(),
    desc: g("air_desc").value,
    __manual: false,   // 已经走到确认这一步，后续走"多轮修正"逻辑时不用再当成空白表单处理
  });
  project.name=name;project.location=loc;project.analysisSites=sites;project.owner=aiReportExtracted.owner||project.owner||"";project.businessScenario=businessScenario;project.landArea=aiReportExtracted.landArea;project.startYear=aiReportExtracted.startYear;project.landNature=aiReportExtracted.landNature;project.desc=aiReportExtracted.desc||project.desc||"";
  saveDraft();
  airSetBusy(true);
  await airSearchLocationCandidates();
  airSetBusy(false);
}

async function airFetchLocationSite(site){
  try{
    const r=await fetch("/api/poi",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"search",address:site.address,projectName:site.name})});
    const d=await r.json(),raw=d.candidates||[];
    return Object.assign({},site,{query:site.address,candidates:window.ProjectWorkflow?.rankLocationCandidates?ProjectWorkflow.rankLocationCandidates(site.address,raw):raw,error:d.ok&&raw.length?"":(d.error||"未找到匹配地址"),selectedIndex:null,searching:false});
  }catch(e){return Object.assign({},site,{query:site.address,candidates:[],error:e.message,selectedIndex:null,searching:false});}
}
function airCaptureLocationSelections(){
  aiReportSiteSearches.forEach((site,index)=>{const checked=document.querySelector('input[name="airLocationCandidate_'+index+'"]:checked');if(checked)site.selectedIndex=+checked.value;});
}
async function airSearchLocationSite(index){
  const input=document.querySelector('.air-location-site-address[data-site-index="'+index+'"]'),address=String(input&&input.value||"").trim();
  if(!address){alert("请先填写这个点位的城市、区、街道、社区/道路或附近地标。");return;}
  airCaptureLocationSelections();
  const current=aiReportSiteSearches[index];if(!current)return;
  current.address=address;current.query=address;current.searching=true;current.error="";current.candidates=[];current.selectedIndex=null;
  const extractedSites=airAnalysisSites();if(extractedSites[index])extractedSites[index].address=address;
  aiReportExtracted.analysisSites=extractedSites;const primary=extractedSites.find(site=>site.role==='primary')||extractedSites[0];aiReportExtracted.location=primary?.address||aiReportExtracted.location;
  const card=aiReportChat.find(message=>message.kind==="locationCard");if(card)card.sites=aiReportSiteSearches;
  renderAiReportMsgs();airSaveState();
  aiReportSiteSearches[index]=await airFetchLocationSite(current);
  if(card)card.sites=aiReportSiteSearches;
  const primarySearch=aiReportSiteSearches.find(site=>site.role==='primary')||aiReportSiteSearches[0];aiReportLocationCandidates=primarySearch?.candidates||[];
  renderAiReportMsgs();airSaveState();
}

async function airSearchLocationCandidates(overrideQuery){
  const ex=aiReportExtracted||{},sites=airAnalysisSites(ex);
  if(overrideQuery&&sites.length===1){sites[0].address=String(overrideQuery).trim();ex.location=sites[0].address;ex.analysisSites=sites;}
  if(sites.some(x=>!x.address)){alert("请为每个点位填写城市、区、街道和社区/道路后再检索。");return;}
  aiReportLocationConfirmed=null;aiReportLocationCandidates=[];aiReportSiteLocations=[];
  const loading=airPushLoading("正在批量核对 "+sites.length+" 个建设地点，请稍后逐个确认…");
  aiReportSiteSearches=await Promise.all(sites.map(airFetchLocationSite));
  const primary=aiReportSiteSearches.find(x=>x.role==="primary")||aiReportSiteSearches[0];
  aiReportLocationCandidates=primary?.candidates||[];
  airResolve(loading,{kind:"locationCard",sites:aiReportSiteSearches});airSaveState();
}

function airLocationCardHtml(m){
  if(airGenerationFlowLocked())return '<div class="air-card air-step-done"><b>地图候选步骤已锁定</b><span>旧地图候选仅作历史记录；已确认点位请查看位置结果，新的位置检索请使用“项目地图”独立工具。</span></div>';
  const sites=(m.sites&&m.sites.length?m.sites:aiReportSiteSearches).slice(0,6);
  const tips='<div class="air-location-tip"><b>批量位置确认（'+sites.length+'个点位）</b><span>每个点位都独立检索、独立确认，不会把同一区的候选混到另一个项目。完整门牌 ＞ 区＋街道＋社区/道路 ＞ 仅区名；没有真实候选的点位会保留为待补，不伪造位置。</span></div>';
  const blocks=sites.map((site,si)=>{
    const rows=(site.candidates||[]).slice(0,15).map((c,i)=>'<label class="air-location-option '+(c.locationMatch==='conflict'?'conflict':'')+'"><input type="radio" name="airLocationCandidate_'+si+'" value="'+i+'" '+(site.selectedIndex===i?'checked':'')+'><span><b>'+escapeHtml(c.name||"未命名位置")+'</b><small>'+escapeHtml([c.district,c.address].filter(Boolean).join(" · ")||"无详细地址")+'</small></span><em>'+(c.locationMatch==='matched'?'行政区匹配':c.locationMatch==='conflict'?'行政区不一致':'请人工核对')+'</em></label>').join('');
    const retry='<div class="air-location-retry"><input class="air-location-site-address" data-site-index="'+si+'" value="'+escapeHtml(site.address||site.query||'')+'" placeholder="补充或修改本点位地址"><button type="button" class="btn ghost air-location-site-refresh" data-site-index="'+si+'" '+(site.searching?'disabled':'')+'>'+(site.searching?'正在重搜…':'↻ 仅重搜此点位')+'</button></div>';
    return '<section class="air-location-site"><div class="air-location-site-title"><b>'+(site.role==='primary'?'主项目':'次项目')+'｜'+escapeHtml(site.name||('点位'+(si+1)))+'</b><span>其他点位不会受影响</span></div>'+retry+(rows?'<div class="air-location-query">真实候选 '+(site.candidates||[]).length+' 条，请选择一项：</div><div class="air-location-list">'+rows+'</div>':'<div class="air-location-error">'+escapeHtml(site.searching?'正在单独检索此点位':(site.error||'暂未找到真实候选'))+(site.searching?'':'。可在上方补充道路、门牌或附近地标后，仅重搜这一项。')+'</div>')+'</section>';
  }).join('');
  return '<div class="air-card">'+tips+blocks+'<div class="air-location-actions"><button type="button" class="btn" id="airConfirmLocation">确认各点位并继续 →</button><button type="button" class="btn ghost" id="airRetryLocation">返回修改点位</button><button type="button" class="btn ghost" id="airLocationSearchAgain">按当前点位重新批量检索</button><button type="button" class="btn ghost" id="airSkipLocation">全部跳过地图检索</button></div></div>';
}

function airLocationResultHtml(m){
  const sites=(m.sites&&m.sites.length?m.sites:aiReportSiteLocations).slice(0,6),primary=sites.find(site=>site.role==='primary')||sites[0],confirmed=sites.filter(site=>site.confirmed&&site.location).length,pending=sites.length-confirmed;
  const rows=sites.map((site,index)=>'<div class="air-completed-location-row"><span><b>'+(site.role==='primary'?'主项目':'次项目')+'｜'+escapeHtml(site.projectName||site.name||('点位'+(index+1)))+'</b><small>'+escapeHtml(site.query||site.address||'未填写地址')+'</small></span><em>'+(site.confirmed&&site.location?'已确认：'+escapeHtml(site.candidateName||site.formattedName||site.name||'地图位置'):'待补地图位置')+'</em></div>').join('');
  const target='airLocationResultDetail_'+m.id;
  return '<div class="air-completed-step"><div class="air-completed-step-head"><span><b>✓ 位置确认已完成</b><small>共'+sites.length+'个点位，已确认'+confirmed+'个'+(pending?'，待补'+pending+'个':'')+'；主项目“'+escapeHtml(primary?.projectName||primary?.name||'未命名')+'”将重点分析。</small></span><button type="button" class="air-card-detail-toggle" data-detail-target="'+target+'">查看详情</button></div><div class="air-completed-step-detail" id="'+target+'" hidden>'+rows+'</div></div>';
}

async function airConfirmLocation(){
  if(airGenerationFlowLocked())return;
  const confirmed=[];
  for(let si=0;si<aiReportSiteSearches.length;si++){
    const site=aiReportSiteSearches[si],checked=document.querySelector('input[name="airLocationCandidate_'+si+'"]:checked');
    if((site.candidates||[]).length&&!checked){alert('请先为“'+(site.name||('点位'+(si+1)))+'”选择正确地址。');return;}
    if(!checked){confirmed.push(Object.assign({},site,{candidates:undefined,skipped:true}));continue;}
    const selected=site.candidates[+checked.value];
    if(selected.locationMatch==='conflict'&&!confirm('“'+site.name+'”的候选行政区与填写地点不一致，仍要采用吗？'))return;
    const locationSite=Object.assign({},site,selected,{name:site.name,projectName:site.projectName||site.name,candidateName:selected.name,candidates:undefined,query:site.address||site.query,confirmed:true});
    if(site.location!==selected.location){
      delete locationSite.poiDesc;
      delete locationSite.poiSurvey;
      delete locationSite.competitors;
    }
    confirmed.push(locationSite);
  }
  aiReportSiteLocations=confirmed;const primary=confirmed.find(x=>x.role==='primary')||confirmed[0];
  aiReportLocationConfirmed=primary;aiReportLocationCandidates=primary?.candidates||[];
  project.analysisSites=confirmed;project.poiLoc=primary?.location||'';project.poiLocLabel=primary?.name||'';project.poiKw=primary?.query||'';
  const locationCard=aiReportChat.find(m=>m.kind==="locationCard");
  if(locationCard){locationCard.kind="locationResult";locationCard.sites=confirmed;locationCard.content="";}
  else airPush({role:"assistant",kind:"locationResult",content:"",sites:confirmed});
  // The map is a read-only companion; opening it must not block report generation.
  if(primary?.location&&typeof openProjectCityMap==='function')void openProjectCityMap(primary);
  airSetBusy(true);
  if(primary?.location)await airRunSurvey(primary);
  if(aiReportSiteLocations!==confirmed)return;
  await airRunSecondarySurveys(confirmed.filter(x=>x!==primary&&x.location));
  if(aiReportSiteLocations!==confirmed)return;
  await airRunSuggest();airSetBusy(false);airSaveState();
}

async function airSkipLocation(){
  if(airGenerationFlowLocked())return;
  if(!confirm("跳过后不会生成地图周边、竞品和POI职住代理数据，但不影响参数推荐与可研框架生成。是否继续？"))return;
  aiReportSiteLocations=airAnalysisSites().map(x=>Object.assign({},x,{projectName:x.name,skipped:true,query:x.address}));aiReportLocationConfirmed=aiReportSiteLocations.find(x=>x.role==='primary')||aiReportSiteLocations[0];project.analysisSites=aiReportSiteLocations;const locationCard=aiReportChat.find(m=>m.kind==="locationCard");if(locationCard){locationCard.kind="locationResult";locationCard.sites=aiReportSiteLocations;locationCard.content="";}
  airPush({role:"assistant",kind:"text",content:"已按你的选择跳过地图检索。报告中需要周边实测数据的位置会标注待补，不会套用其他行政区结果。"});
  airSetBusy(true);await airRunSuggest();airSetBusy(false);airSaveState();
}

/* 信息一确认，先列出高德候选并由用户人工选择；只有确认后的坐标才会跑周边配套和竞品调研。
   复用的还是 poi.js 里那三个接口
   （/api/poi 的 search / 周边 / competitors），查到的 project.poiDesc / project.competitors
   跟标准向导写的是同一份字段，会被 surveyBrief() 自动带进后续生成的每一节里，不用额外接线。
   查不到、没配AMAP_KEY、接口挂了——都只是跳过，不能卡住后面的参数推荐和测算。 */
function airSavePoiSurvey(site,result) {
  if (result.location === site.location && typeof result.observedAt === 'string') {
    site.poiSurvey = {location: result.location, observedAt: result.observedAt};
  } else {
    delete site.poiSurvey;
  }
}

async function airRunSurvey(confirmedCandidate){
  const ex = aiReportExtracted;
  const kw = ((ex.location||"") + (ex.projectName||"")).trim();
  if(!kw) return;
  const surveyDraft=project, surveySites=aiReportSiteLocations;
  const loading = airPushLoading("正在检索项目周边配套与竞品（高德地图）…");
  try{
    const selected=confirmedCandidate||aiReportLocationConfirmed;
    const best=surveySites.find(site=>site===selected || (selected?.id && site.id===selected.id && site.location===selected.location)) || selected;
    if(!best||!best.location){airResolve(loading,{kind:"text",content:"尚未确认地图位置，已跳过周边检索。"});return;}
    project.poiLoc = best.location; project.poiLocLabel = best.name; project.poiKw = kw;

    const [poiRes, cpRes] = await Promise.all([
      fetch("/api/poi", {method:"POST", headers:Object.assign({"Content-Type":"application/json"}, authHeaders()),
        body: JSON.stringify({location: best.location})}).then(r=>r.json()).catch(()=>({ok:false})),
      fetch("/api/poi", {method:"POST", headers:Object.assign({"Content-Type":"application/json"}, authHeaders()),
        body: JSON.stringify({action:"competitors", location: best.location})}).then(r=>r.json()).catch(()=>({ok:false})),
    ]);
    if(project!==surveyDraft || aiReportSiteLocations!==surveySites)return;

    const poiLines = [];
    if(poiRes.ok){
      Object.entries(poiRes.pois||{}).forEach(([lab, items])=>{
        if(items && items.length) poiLines.push(lab+"："+items.map(p=>p.name+(p.dist!=null?"（约"+p.dist+"km）":"")).join("、"));
      });
    }
    if(poiLines.length){
      project.poiDesc = poiLines.join("\n");best.poiDesc=project.poiDesc;
      airSavePoiSurvey(best,poiRes);
    }

    let cpText = "";
    if(cpRes.ok && (cpRes.competitors||[]).length){
      project.competitors = cpRes.competitors.map(c=>({ name:c.name, dist:c.dist!=null?String(c.dist):"", rent:"", occ:"",
        note:"（地图抓取，租金/出租率须人工调研）" }));
      best.competitors=project.competitors;
      cpText = cpRes.competitors.slice(0,6).map(c=>c.name+(c.dist!=null?"（约"+c.dist+"km）":"")).join("、");
    }
    saveDraft();

    const msg = "📍 已按「"+best.name+"」自动检索周边情况（高德地图）：\n"
      + (poiLines.length? poiLines.join("\n") : "3公里内未检索到明显配套。") + "\n"
      + (cpText? "周边竞品公寓：" + cpText + "（名称/距离为地图实测，租金与出租率暂无公开数据，报告里会标注待人工调研）"
                : "3公里内未检索到同类竞品公寓。");
    airResolve(loading, {kind:"text", content: msg});

    await airRunDemandSurvey(ex, best);
  }catch(e){
    airResolve(loading, {kind:"text", content:"周边检索出了点问题（"+e.message+"），已跳过，不影响后续测算。", retry:{type:"survey"}});
  }
}

async function airRunSecondarySurveys(sites){
  if(!sites.length)return;
  const surveyDraft=project, surveySites=aiReportSiteLocations;
  const loading=airPushLoading("正在按次项目精简模式检索其余 "+sites.length+" 个点位的周边差异…"),summaries=[];
  for(const site of sites){
    try{
      const [poiRes,cpRes,popRes]=await Promise.all([
        fetch("/api/poi",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({location:site.location})}).then(r=>r.json()).catch(()=>({ok:false})),
        fetch("/api/poi",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"competitors",location:site.location})}).then(r=>r.json()).catch(()=>({ok:false})),
        fetch("/api/population?lookup=1&location="+encodeURIComponent(site.address||site.query||""),{headers:authHeaders()}).then(r=>r.json()).catch(()=>({ok:false})),
      ]);
      if(project!==surveyDraft || aiReportSiteLocations!==surveySites)return;
      const balData=await fetch("/api/poi",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"balance",location:site.location})}).then(r=>r.json()).catch(()=>({ok:false}));
      if(project!==surveyDraft || aiReportSiteLocations!==surveySites)return;
      const poiLines=[];if(poiRes.ok)Object.entries(poiRes.pois||{}).forEach(([label,items])=>{if(items?.length)poiLines.push(label+'：'+items.map(p=>p.name+(p.dist!=null?'（约'+p.dist+'km）':'')).join('、'));});
      site.poiDesc=poiLines.join('\n');site.competitors=cpRes.ok?(cpRes.competitors||[]).slice(0,6):[];
      airSavePoiSurvey(site,poiLines.length?poiRes:{});
      if(popRes.ok&&popRes.item){const it=popRes.item;site.populationText=(it.street?it.city+it.district+it.street:it.city+it.district)+'常住人口约'+it.population+'万人（'+it.year+'年，来源：'+(it.source||'人工整理')+'）';}
      if(balData.ok&&(balData.resiCount+balData.jobCount)>0){const total=balData.resiCount+balData.jobCount,jobRatio=Math.round(balData.jobCount/total*100);site.balanceText='3公里内住宅小区类POI '+balData.resiCount+'个，企业/写字楼/产业园类POI '+balData.jobCount+'个，岗位类POI占比约'+jobRatio+'%';}
      summaries.push('“'+site.name+'”已取得'+(poiLines.length?poiLines.length+'类周边配套':'0类周边配套')+'、'+site.competitors.length+'个竞品候选'+(site.populationText?'、人口依据':'、人口待补')+(site.balanceText?'、职住代理指标':'、职住待补'));
    }catch(e){site.surveyError=e.message;summaries.push('“'+site.name+'”周边检索待补');}
  }
  project.analysisSites=aiReportSiteLocations;saveDraft();
  airResolve(loading,{kind:"text",content:'次项目批量检索完成：'+summaries.join('；')+'。生成正文时只提炼与主项目不同、且会影响结论的内容。'});
}

/* 人口 + 职住平衡：跟周边配套分开发一条消息，因为这两样的"能查到多少"差异很大——
   职住平衡用的是同一个高德接口，基本总能出个参考数；人口是自建参考表，很可能查无此地，
   混在一条消息里会让"查到的"和"没查到的"分不清楚。 */
async function airRunDemandSurvey(ex, best){
  try{
    const [popRes, balData] = await Promise.all([
      fetch("/api/population?lookup=1&location="+encodeURIComponent(ex.location||""), {headers: authHeaders()}).then(r=>r.json()).catch(()=>({ok:false})),
      fetch("/api/poi", {method:"POST", headers:Object.assign({"Content-Type":"application/json"}, authHeaders()),
        body: JSON.stringify({action:"balance", location: best.location})}).then(r=>r.json()).catch(()=>({ok:false})),
    ]);

    const lines = [];
    if(popRes.ok && popRes.item){
      const it = popRes.item;
      const label = (it.street? it.city+it.district+it.street : it.city+it.district);
      project.populationText = label+"常住人口约"+it.population+"万人（"+it.year+"年，来源："+(it.source||"人工整理")+"）";
      best.populationText=project.populationText;
      lines.push("👥 人口参考："+project.populationText);
    }else{
      lines.push("👥 人口参考：本地未收录「"+(ex.location||"")+"」的人口数据，需求分析章节会标注「待人工核实统计部门最新数据」，不会编造人口数字。");
    }

    if(balData.ok && (balData.resiCount+balData.jobCount)>0){
      const total = balData.resiCount + balData.jobCount;
      const jobRatio = Math.round(balData.jobCount/total*100);
      project.balanceText = "3公里内住宅小区类POI "+balData.resiCount+"个，企业/写字楼/产业园类POI "+balData.jobCount+"个，岗位类POI占比约"+jobRatio+"%";
      best.balanceText=project.balanceText;
      lines.push("🏢 职住平衡参考（POI密度，非官方职住比）："+project.balanceText+"。");
    }

    if(lines.length) airPush({role:"assistant", kind:"text", content: lines.join("\n")});
    saveDraft();
  }catch(e){ /* 这一步失败不影响已经跑完的周边检索和后续参数推荐 */ }
}

/* ================= 阶段② 推参：纯数据查询，不调用AI ================= */
async function airRunSuggest(){
  const calcType = aiReportExtracted.calcType;
  const loading = airPushLoading("正在从历史项目案例库匹配参数…");
  try{
    const r = await airResearchRequest({method:"POST",
      headers: Object.assign({"Content-Type":"application/json"}, authHeaders()),
      body: JSON.stringify({action:"suggest", calcType, location: aiReportExtracted.location,
        explicitParams: aiReportExtracted.landArea!=null ? {landArea:aiReportExtracted.landArea} : {}})},'parameters');
    const d = await r.json();
    if(!d.ok){
      airResolve(loading, {kind:"text", content:"参数推荐失败："+(d.error||"未知错误"), retry:{type:"suggest"}});
      return;
    }
    aiReportSuggested = { calcType, params:d.params, sources:d.sources, keyFields:d.keyFields, requiredFields:d.requiredFields||[], paramMeta:d.paramMeta||{}, sourceHierarchy:d.sourceHierarchy||[] };
    aiReportParamsConfirmed = false;
    const caseNote = d.caseCount? ("案例库中共有 "+d.caseCount+" 个「"+AI_TYPE_CN[calcType]+"」历史案例，其中 "+d.regionCaseCount+" 个与本项目同区域。")
      : "案例库中暂无「"+AI_TYPE_CN[calcType]+"」的已确认历史案例，以下参数为行业默认值，请务必人工核实。";
    airResolve(loading, {kind:"text", content:"已整理测算参数（约"+Object.keys(d.params).length+"项）。"+caseNote+" 本次入选关键指标 "+d.keyFields.length+" 项，请重点核对；必要项目时间安排和缺失资料仍须补充，不能用其他项目事实替代。"});
    airPush({role:"assistant", kind:"confirmCard"});
    await airSaveState();
  }catch(e){
    airResolve(loading, {kind:"text", content:"网络异常，参数推荐失败：" + e.message, retry:{type:"suggest"}});
  }
}

function airFormatParamValue(value,meta){
  const unit=String(meta&&meta.unit||"");
  if(value==null||value==="")return "—";
  const numberText=n=>Number(n).toLocaleString("zh-CN",{maximumFractionDigits:4});
  if(Array.isArray(value)){
    if(unit==="比例")return value.map(x=>Number.isFinite(+x)?numberText(+x*100)+"%":String(x)).join("、");
    return value.map(x=>Number.isFinite(+x)?numberText(+x):String(x)).join("、")+(unit&&unit!=="—"?" "+unit:"");
  }
  if(typeof value==="object")return JSON.stringify(value);
  if(typeof value==="number"){
    if(unit==="比例")return numberText(value*100)+"%";
    if(unit==="%")return numberText(value)+"%";
    if(unit==="年"||unit==="月")return String(value)+unit;
    return numberText(value)+(unit&&unit!=="—"?" "+unit:"");
  }
  return String(value);
}

function airPersistentCardHtml(kind,title,summary,content,defaultCollapsed){
  const saved=aiReportCollapsedCards&&aiReportCollapsedCards[kind],collapsed=saved==null?!!defaultCollapsed:!!saved;
  return '<details class="air-persistent-card" data-air-card="'+escapeHtml(kind)+'" '+(collapsed?'':'open')+'>'
    +'<summary><span><b>'+escapeHtml(title)+'</b><small>'+escapeHtml(summary||"")+'</small></span><span class="air-persistent-card-toggle"><i class="when-open">收起</i><i class="when-closed">展开</i></span></summary>'
    +'<div class="air-persistent-card-content">'+content+'</div></details>';
}

function airConfirmCardHtml(){
  const sug = aiReportSuggested;
  if(!sug){
    if(!airGenerationFlowLocked()||!calcParams)return "";
    const rows=Object.entries(calcParams).map(([key,value])=>'<div class="air-other-param-row"><span><b>'+escapeHtml(key)+'</b></span><span class="air-other-param-value">'+escapeHtml(airFormatParamValue(value,{}))+'</span><span>历史测算参数；原始来源未随旧会话保存</span></div>').join('');
    return airPersistentCardHtml("params","测算参数与数据来源","历史会话无AI推荐记录；'+Object.keys(calcParams).length+'项参数可核对",'<div class="air-card"><div class="air-step-done"><b>来源记录不完整</b><span>以下是当前项目保存的测算参数，不将其冒充为AI推荐值或已核实来源。项目上传材料和逐节所需来源请查看“数据与材料来源”。</span></div><div class="air-other-param-list"><div class="air-other-param-row head"><span>参数</span><span>当前值</span><span>来源</span></div>'+rows+'</div></div>',false);
  }
  const alreadyCalculated=airGenerationFlowLocked()||airStageAtLeast("calculated");
  if(!alreadyCalculated&&aiReportCalculationMode==='full'){
    return airPersistentCardHtml('params','全量参数测算','推荐初值不是最终测算', '<div class="air-card"><b>请进入上方“全量财务测算”逐项核对</b><p>已准备 '+Object.keys(sug.params||{}).length+' 项推荐参数。完整参数界面可调整租金、收楼方式、运营费用、还款计划、月份安排及税率，也可引用经验项目；执行测算后明确采用结果，再回到本可研继续。</p><p>若只需快速初测，可在上方切换“关键参数输入”。两条路径使用同一计算引擎，不自动确认资料来源。</p></div>',false);
  }
  const suggestedParams=sug.params||{},suggestedSources=sug.sources||{},keyFields=sug.keyFields||[];
  const shownParams=alreadyCalculated&&calcParams?calcParams:suggestedParams;
  const confCls = c => c==="高"?"air-conf-hi":c==="中"?"air-conf-mid":"air-conf-lo";
  const confirmFields=[...keyFields,...(sug.requiredFields||[])];
  const rows = confirmFields.map(f=>{
    const src = suggestedSources[f.key] || {};
    const val = (shownParams[f.key]!=null? shownParams[f.key] : "");
    const disp = f.inputKind==='rates'&&Array.isArray(val)?val.join('; '):f.pct ? (val!==""? Math.round(val*100): "") : val;
    const evid = (src.evidence||[]).length
      ? '<details class="air-kf-evidence"><summary>查看依据</summary><div class="air-kf-evidence-body">'
        + src.evidence.map(e=>{const head=escapeHtml(e.label||e.name||"依据");if(e.value!==undefined)return head+'：'+(f.pct?Math.round(e.value*100)+'%':e.value);return head+escapeHtml([e.version,e.sourceRef].filter(Boolean).length?'｜'+[e.version,e.sourceRef].filter(Boolean).join('｜'):'');}).join('<br>')
        + '</div></details>'
      : '';
    return '<div class="air-kf-row">'
      +'<div><div class="air-kf-label">'+f.label+'</div><div class="air-kf-src">'+escapeHtml(src.from||(alreadyCalculated?'历史来源未保存':''))+'</div>'+evid+'</div>'
      +'<input class="air-kf" data-key="'+escapeHtml(f.key)+'" data-kind="'+escapeHtml(f.inputKind||'number')+'" data-pct="'+(f.pct?1:0)+'" type="'+(f.inputKind==='month'?'month':f.inputKind==='rates'||f.inputKind==='mode'?'text':'number')+'" step="any" value="'+escapeHtml(String(disp))+'" '+(alreadyCalculated?'disabled ':'')
        +(f.pct?' title="百分比，如90表示90%"':'')+'>'
      +'<span class="air-conf '+confCls(src.confidence||"低")+'">'+(src.confidence||"低")+'</span>'
      +(src.requiresManualConfirmation?(alreadyCalculated?'<span style="font-size:11px;color:var(--ok-green);">✓ 已人工确认</span>':'<label style="font-size:11px;white-space:nowrap;"><input class="air-kf-confirm" data-key="'+f.key+'" type="checkbox"> 人工确认</label>'):src.from?'<span style="font-size:11px;color:var(--ok-green);">资料已给定</span>':'<span style="font-size:11px;">来源未记录</span>')
      +'</div>';
  }).join("");
  const keySet = new Set(confirmFields.map(f=>f.key));
  const otherKeys = Object.keys(suggestedParams).filter(k=>!keySet.has(k));
  const otherManual = otherKeys.filter(k=>(suggestedSources[k]||{}).requiresManualConfirmation);
  const sourceCounts = {};
  Object.values(suggestedSources).forEach(src=>{ const k=src.sourceCode||"unknown"; sourceCounts[k]=(sourceCounts[k]||0)+1; });
  const sourceNames={project_excel:"项目Excel",project_document:"项目正式资料",binding_rule:"适用硬规则",regional_case:"同区域案例",general_case:"其他案例",industry_fallback:"行业兜底",expert_default:"专家默认"};
  const sourceSummary=Object.entries(sourceCounts).map(([k,n])=>(sourceNames[k]||k)+" "+n+"项").join("｜");
  const otherDetails=otherKeys.length?'<details style="margin-top:10px;"><summary style="font-size:12px;cursor:pointer;">查看其余 '+otherKeys.length+' 项参数及来源</summary><div class="air-other-param-list">'
    +'<div class="air-other-param-row head"><span>参数</span><span>当前值</span><span>来源/依据</span><span>确认状态</span></div>'
    +otherKeys.map(k=>{const s=suggestedSources[k]||{},m=(sug.paramMeta&&sug.paramMeta[k])||{},value=shownParams[k];return '<div class="air-other-param-row"><span><b>'+escapeHtml(m.label||k)+'</b><br><code>'+escapeHtml(k)+'</code></span><span class="air-other-param-value">'+escapeHtml(airFormatParamValue(value,m))+'</span><span>'+escapeHtml(s.from||"历史来源未保存")+'</span><span>'+(s.requiresManualConfirmation?'待批量确认':s.from?'资料已给定':'来源未记录')+'</span></div>';}).join("")+'</div></details>':'';
  const content = '<div class="air-card">'
    +'<div style="font-size:11.5px;color:var(--ink-soft);margin-bottom:10px;">来源层级：'+escapeHtml((sug.sourceHierarchy||[]).join(" → "))+'</div>'
    +'<div style="font-size:11.5px;color:var(--ink-soft);margin-bottom:10px;">本次全量来源：'+escapeHtml(sourceSummary)+'</div>'
    +(alreadyCalculated?'<div class="air-step-done"><b>✓ 参数已经人工确认，财务测算已完成</b><span>当前参数只读展示；如需调整，可在下方对话中直接说明要修改的参数和值，系统会先预演影响。</span></div>':'<div class="air-bulk-confirm"><div><b>已逐项核对数值和依据？</b><span>可一次勾选本卡片全部待人工确认项；不会自动开始测算。</span></div><button type="button" class="btn" id="airConfirmAll">批量人工确认全部</button><span id="airConfirmAllState"></span></div>')
    + rows
    + otherDetails
    +(!alreadyCalculated&&otherManual.length?'<label style="display:block;margin-top:10px;font-size:11.5px;"><input class="air-kf-confirm" data-key="__other_batch" type="checkbox"> 已批量核对其余 '+otherManual.length+' 项案例/兜底/默认参数（低影响项后续还会做联合扰动验证）</label>':'')
    +'<div style="margin-top:12px; display:flex; gap:10px; align-items:center; flex-wrap:wrap;">'
    +(alreadyCalculated?'<span class="air-complete-pill">测算步骤已完成</span>':'<button class="btn" id="airConfirmParams">确认，开始测算 →</button>')
    +'<span style="font-size:11.5px; color:var(--ink-soft);">其余约'+(Object.keys(suggestedParams).length-keyFields.length)+'项参数的当前值、单位和来源已列在上方折叠区</span>'
    +'</div></div>';
  return airPersistentCardHtml("params",alreadyCalculated?"关键参数（已确认）":"关键参数确认",alreadyCalculated?"测算已完成，可展开查看参数与来源":"请核对"+keyFields.length+"个关键参数后开始测算",content,alreadyCalculated);
}

/* ================= 阶段③④ 确认→测算：读7个字段，合并成完整参数，跑确定性引擎 ================= */
function airIrrTakeaway(irr){
  if(irr==null) return "现金流全周期内没有出现正负切换，IRR无法计算，建议先检查投资与收入是否匹配。";
  if(irr < 0) return "IRR为负，说明项目自身经营现金流不足以覆盖投资成本，通常需要财政补贴或土地政策支持才能落地，建议重点核查租金/售价与融资成本这两个参数。";
  if(irr < 3) return "IRR低于保障房项目常见的资金成本基准（约3%~4%），财务自平衡能力偏弱，建议关注出租率/去化速度与运营成本假设。";
  if(irr < 6) return "IRR处于保障房项目的常见区间，财务基本可平衡，仍建议结合敏感性分析复核关键参数。";
  return "IRR高于保障房项目的常见水平，建议核实参数是否偏乐观（尤其是租金/售价与出租率假设）。";
}

async function aiReportConfirmParams(){
  if(aiReportBusy || airGenerationFlowLocked() || !aiReportSuggested) return;
  aiReportCalculationMode='quick';
  const researchCalculation=window.ResearchUI?.active()?ResearchUI.capture('calculation'):null;
  if(researchCalculation)await ResearchUI.guard(researchCalculation);
  const sug = aiReportSuggested;
  const pending=[...document.querySelectorAll(".air-kf-confirm:not(:checked)")];
  if(pending.length){ alert("还有 "+pending.length+" 个案例/兜底来源参数未勾选人工确认。请核对依据和值后再继续。"); return; }
  const edited = {};
  let invalidField='';
  document.querySelectorAll(".air-kf").forEach(inp=>{
    const key = inp.dataset.key;
    if(inp.dataset.kind==='month'){if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(inp.value))invalidField=key;else edited[key]=inp.value;return;}
    if(inp.dataset.kind==='mode'){if(!(key==='operateCostMode'?['per-unit','rent-percent']:['lease','rent-percent','share']).includes(inp.value.trim()))invalidField=key;else edited[key]=inp.value.trim();return;}
    if(inp.dataset.kind==='rates'){const parts=inp.value.split(/[;；]/).map(x=>x.trim()),rates=parts.map(Number);if(parts.some(x=>!x)||rates.some(x=>!Number.isFinite(x)||x<0||x>1))invalidField=key;else edited[key]=rates;return;}
    let v = parseFloat(inp.value);
    if(!isFinite(v)){invalidField=key;return;}
    if(inp.dataset.pct==="1") v = v/100;
    edited[key] = v;
  });
    const finalParams = Object.assign({}, sug.params, edited);
  if(sug.calcType==='gaibao'&&finalParams.occupancyMode==='monthly-phases'){
    finalParams.rampStartMonth=finalParams.operateStartMonth;
    const match=/^(\d{4})-(\d{2})$/.exec(finalParams.rampEndMonth||'');
    if(match){const next=Number(match[1])*12+Number(match[2]);finalParams.stableStartMonth=Math.floor(next/12)+'-'+String(next%12+1).padStart(2,'0');}
    if(Array.isArray(finalParams.rampRates))finalParams.rampOcc=finalParams.rampRates[0];
  }
  const ex = aiReportExtracted || {};
  if(ex.startYear) finalParams.buildStart = ex.startYear;

  airSetBusy(true);
  try{
    calcType = sug.calcType;   // calc.js 的全局测算类型
    calcParams = finalParams;
    // 人工确认后的值就是本项目正式参数。同步回推荐对象，保证刷新后的只读卡、测算快照和引擎口径一致。
    sug.params = Object.assign({}, finalParams);
    calcResult = runCalcEngine(calcType, calcParams);
    calcResult.__ctype = calcType;
    if(calcType === "gaibao"){
      try{ calcResult.sens = computeSensitivity(calcParams); }catch(e){}
      try{ calcResult.modeCompare = computeModeCompare(calcParams); }catch(e){}
    }
    scParams = calcParams; scResult = calcResult;   // 供导出/审查等共享部件读取
    if(window.ReportLogicCore){try{await ReportLogicCore.load(calcType);}catch(e){}}
    if(researchCalculation)await ResearchUI.guard(researchCalculation);
    aiReportParamsConfirmed = true;
    if(!currentProjectId&&!window.ResearchUI?.active()){currentProjectId=genProjectId();rememberActiveProjectId(currentProjectId);}
    if(window.ProjectWorkflow)window.ProjectWorkflow.createCalcSnapshot(projectWorkflow,calcType,calcParams,calcResult,{reason:"AI可研参数人工确认",confirmedBy:typeof getUser==="function"?getUser():""});
    saveDraft();
    const s = calcResult.summary;
    const fmt = x=> (x==null? "—": Number(x).toLocaleString("zh-CN",{maximumFractionDigits:2}));
    airPush({role:"assistant", kind:"calcResult", content:"✅ 财务测算完成：全投资IRR "+(s.irr==null?"无法计算":s.irr+"%")+"，全周期总收入 "+fmt(s.totalIncome)+" 万元，净利润合计 "+fmt(s.totalNetProfit)+" 万元，累计净现值 "+fmt(s.totalNpv)+" 万元。\n数字均由确定性引擎计算得出，可在导出的Excel/测算说明书中复核。\n"+airIrrTakeaway(s.irr)});
    // 测算和"起草报告"是两件事——测算完先停在这里，让人看一眼数字对不对，
    // 确认要继续了再点下面这个按钮去跑40次AI调用，不要测算一完事就自动开始写报告
    airPush({role:"assistant", kind:"genConfirm"});
    airSaveState();
  }catch(e){
    airPush({role:"assistant", kind:"text", content:"测算失败："+e.message+"。可以返回上面调整参数后重新点击「确认，开始测算」。"});
  }
  airSetBusy(false);
}

function airSyncConfirmButtonState(){
  const btn=document.getElementById("airConfirmParams");if(!btn)return;
  const pending=document.querySelectorAll(".air-kf-confirm:not(:checked)").length;
  btn.disabled=pending>0;btn.title=pending?"请先完成人工确认（尚有 "+pending+" 项）":"全部参数已确认，可以开始测算";
}

function airCurrentPartialCandidateBatch(){
  if(typeof projectWorkflow==='undefined')return null;
  if(window.ProjectWorkflow?.currentCandidateBatchAcceptance){const current=ProjectWorkflow.currentCandidateBatchAcceptance(projectWorkflow,chapters);return current?.status==='partial'?current:null;}
  const version=(projectWorkflow.reportVersions||[]).find(item=>item.id===projectWorkflow.currentReportVersionId);
  if(version?.candidateBatchAcceptance?.status!=='partial')return null;
  // A historical partial snapshot must not label a later or manually edited body.
  const body=list=>(list||[]).map(c=>({cn:c.cn,name:c.name,checked:c.checked!==false,sections:(c.sections||[]).map(s=>({t:s.t,content:s.content||'',editedHtml:s.editedHtml||null}))}));
  return JSON.stringify(body(chapters))===JSON.stringify(body(version.chapters))?version.candidateBatchAcceptance:null;
}
function airReportGenerationStatus(){
  let status;
  if(window.ProjectWorkflow?.reportGenerationStatus)status=ProjectWorkflow.reportGenerationStatus(chapters);
  else{
    const all=chapters.filter(c=>c.checked!==false).flatMap(c=>c.sections||[]),generated=all.filter(reportHasVisibleBody).length;
    status={total:all.length,generated,remaining:Math.max(0,all.length-generated),complete:all.length>0&&generated===all.length};
  }
  const partial=typeof airCurrentPartialCandidateBatch==='function'?airCurrentPartialCandidateBatch():null;
  if(partial)status.partialUpdate=partial;
  const delivery=typeof airReportLengthDelivery==='function'?airReportLengthDelivery():null;
  status.bodyComplete=status.complete;
  if(partial)status.complete=false;
  if(delivery?.applicable){status.lengthDelivery=delivery;status.lengthPending=delivery.status!=='within-range';if(status.lengthPending)status.complete=false;}
  const initial=window.ReportInitialDeliveryRuntime?.status?.();
  if(initial?.active){status.initialDelivery=initial;status.deliveryPending=!initial.complete;if(status.deliveryPending)status.complete=false;}
  return status;
}
function airReportLengthDelivery(candidateSections){
  const api=window.ReportCompletionContract,plan=window.ReportLengthUI?.savedPlan?.();
  if(!api?.reviewLength||(!plan&&!window.ReportLengthUI?.reviewDelivery))return null;
  const projected=candidateSections instanceof Set?candidateSections:null;
  const entries=chapters.filter(c=>c.checked!==false).flatMap(c=>(c.sections||[]).map(s=>({key:c.name+' / '+s.t,text:projected?.has(s)&&s.pendingRevision?String(s.pendingRevision.after||''):String(s.editedHtml||s.content||'')})));
  const review=window.ReportLengthUI?.reviewDelivery?ReportLengthUI.reviewDelivery(entries):api.reviewLength(entries,plan);
  if(!review)return null;
  const initial=!projected?window.ReportInitialDeliveryRuntime?.status?.():null;
  if(initial?.active&&initial.planId===review.planId&&!['stale-plan','incomplete'].includes(review.status))return {...review,wordStatus:review.status,status:initial.complete?'within-range':'delivery-pending',initialDelivery:initial,actualPages:initial.pages||null,targetRole:initial.targetRole,projected:false};
  return {...review,projected:!!projected};
}
function airLengthDeliveryCopy(delivery){
  if(!delivery?.applicable)return '';
  if(delivery.status==='stale-plan')return delivery.message;
  if(delivery.initialDelivery){
    const initial=delivery.initialDelivery;
    if(initial.complete&&initial.targetRole==='pages-primary')return '当前整份报告已按正常 Word 模板排版，共 '+initial.pages+' 页，达到确认的页数范围。正文 '+delivery.actual+' 字仅供参考；仍请核对具体事实和分析内容。';
    if(initial.complete)return '当前正文 '+delivery.actual+' 字，在确认的 '+delivery.min+'–'+delivery.max+' 字范围内；整份 Word 已正常排版，共 '+initial.pages+' 页。具体事实和分析内容仍须核对。';
    return (initial.pages?'最近一次整份 Word 排版为 '+initial.pages+' 页。':'整份 Word 页数尚未核对完成。')+'正文已经保留；'+(typeof reportInitialDeliveryReasonCopy==='function'?reportInitialDeliveryReasonCopy(initial.reason):'本轮仍在补齐和核对中')+'，目前不算整篇达标。';
  }
  const numbers='已确认目标 '+delivery.target+' 字；'+(delivery.projected?'接受后预计正文 ':'当前正文 ')+delivery.actual+' 字（'+(delivery.projected?'仅计将接受的候选，不含表格':'不含表格和候选稿')+'），核对范围 '+delivery.min+'–'+delivery.max+' 字。';
  if(delivery.status==='short')return numbers+'还差 '+delivery.shortfall+' 字才到下沿，不能算按要求完成。请补充薄弱分析，不要加套话，也不用重写已写好的小节。';
  if(delivery.status==='over')return numbers+'已超出确认范围，请先核对重复内容；系统不会自动删正文或压平标题。';
  if(delivery.status==='incomplete')return numbers+'仍有正文缺失或目录与计划不一致，不能算整篇完成。';
  return numbers+'字数在确认范围内；内容质量仍须核对，实际页数以 Word 排版为准。';
}
function airLengthDeliveryMeta(delivery){
  if(!delivery?.applicable)return null;
  return {schemaVersion:1,status:delivery.status,planId:delivery.planId||null,target:delivery.target,actual:delivery.actual,min:delivery.min,max:delivery.max,...(delivery.initialDelivery?{targetRole:delivery.targetRole,actualPages:delivery.actualPages,initialDeliveryStatus:delivery.initialDelivery.status,paginationReceipt:delivery.initialDelivery.receipt||null}:{}),checkedAt:new Date().toISOString()};
}
function airLengthDeliveryHtml(){
  const delivery=airReportLengthDelivery();if(!delivery?.applicable)return '';
  const rows=(delivery.sections||[]).filter(row=>!row.basis&&row.shortfall>0),attr=value=>escapeHtml(String(value??'')).replace(/"/g,'&quot;');
  const locate=row=>{const c=chapters.find(c=>c.checked!==false&&(c.sections||[]).some(s=>c.name+' / '+s.t===row.key));return c?{c,si:c.sections.findIndex(s=>c.name+' / '+s.t===row.key)}:null;};
  const gaps=rows.map(row=>{const hit=locate(row);return hit?'<li><button type="button" class="air-doc-tool air-candidate-issue-locate" data-cn="'+attr(hit.c.cn)+'" data-si="'+hit.si+'">'+escapeHtml(row.key)+'</button>：已写 '+row.actual+' / 分配 '+row.target+' 字'+(hit.c.sections[hit.si].locked?'（已锁定，不能自动改）':hit.c.sections[hit.si].pendingRevision?'（已有候选，请先处理）':'')+'</li>':'';}).join('');
  const headline=delivery.initialDelivery?.targetRole==='pages-primary'?(delivery.actualPages?delivery.actualPages+' 页':'等待整份 Word 排版'):delivery.actual+' / '+delivery.target+' 字';
  return '<details class="air-length-delivery" style="flex-basis:100%;width:100%" '+(delivery.status==='within-range'?'':'open')+'><summary>篇幅核对 · '+headline+'</summary><p>'+escapeHtml(airLengthDeliveryCopy(delivery))+'</p><ul>'+(delivery.chapters||[]).map(row=>'<li>'+escapeHtml(row.key)+'：已写 '+row.actual+' / 分配 '+row.target+' 字</li>').join('')+'</ul>'+(gaps?'<details><summary>查看篇幅偏少的小节（仅定位，不拒收、不自动改）</summary><ol>'+gaps+'</ol></details>':'')+(delivery.status==='short'&&rows.length?'<button type="button" class="air-doc-tool air-length-fill" '+(aiReportBusy||aiReportImpactedProgress?.active||airAcceptCandidatesBusy?'disabled':'')+'>仅补充篇幅不足的小节</button>':'')+'</details>';
}
function airRefreshLengthDelivery(){
  const current=document.querySelector?.('#airDocPane .air-length-delivery');
  if(current)current.outerHTML=airLengthDeliveryHtml();
}
async function airFillLengthGaps(){
  const delivery=airReportLengthDelivery();if(!delivery?.applicable||delivery.status!=='short')return;
  return airGenerateImpactedCandidates(false,false,(delivery.sections||[]).filter(row=>!row.basis&&row.shortfall>0).map(row=>row.key));
}
function airIsIncompleteGenerationMessage(message){
  return !!message&&(message.kind==="generationIncomplete"||(
    message.kind==="text"&&/^本轮实际完成\s*\d+\/\d+\s*个子标题，仍有\s*\d+\s*个没有正文/.test(String(message.content||""))
  ));
}
function airGenerationIncompleteHtml(message){
  const coverage=airReportGenerationStatus();
  if(coverage.partialUpdate)return '<div class="air-card"><b>本轮更新尚未完成</b><div>旧正文仍在，当前不是整篇新版完成；'+Number(coverage.partialUpdate.unresolved||0)+' 节仍待处理。请打开报告，查看“候选问题清单”。</div><div style="margin-top:12px;"><button type="button" class="btn air-resume-inline-btn">查看报告并处理剩余候选</button><button type="button" class="btn ghost air-act air-act-btn" data-act="exportWord">下载当前阶段 Word</button></div></div>';
  if(coverage.bodyComplete&&(coverage.lengthPending||coverage.deliveryPending))return '<div class="air-card"><b>'+(coverage.initialDelivery?.active?'正文已保留，整篇仍待核对':'小节都有正文，但还没达到确认篇幅')+'</b><p>'+escapeHtml(airLengthDeliveryCopy(coverage.lengthDelivery))+'</p><button type="button" class="btn air-resume-inline-btn">'+(coverage.initialDelivery?.active?'继续本轮补齐和页数核对':'查看篇幅与薄弱小节')+'</button><button type="button" class="btn ghost air-act air-act-btn" data-act="exportWord">下载当前阶段 Word</button></div>';
  if(coverage.complete)return '<div class="air-step-done"><b>✓ 当前报告已完整生成</b><span>已完成 '+coverage.generated+'/'+coverage.total+' 个子标题。</span></div>';
  const content=message&&message.content||("本轮实际完成 "+coverage.generated+"/"+coverage.total+" 个子标题，仍有 "+coverage.remaining+" 个没有正文。不会标记为完成，也不会覆盖上一完整版本。");
  return '<div class="air-card"><div>'+(window.MD?window.MD.renderHtml(content):escapeHtml(content))+'</div>'
    +'<div style="margin-top:12px;"><button type="button" class="btn air-resume-inline-btn">▶ 继续生成剩余 '+coverage.remaining+' 节</button></div></div>';
}
function airRebuildPendingGenerationTasks(){
  const tasks=[];
  chapters.filter(c=>c.checked!==false).forEach(c=>(c.sections||[]).forEach((s,si)=>{
    if(!reportHasVisibleBody(s))tasks.push({c,s,si});
  }));
  aiReportPendingTasks=tasks;
  return tasks;
}
async function airResumeGeneration(){
  if(aiReportBusy)return;
  const coverage=airReportGenerationStatus();
  if(coverage.partialUpdate){airOpenExistingReport('旧正文仍在，但本轮更新尚未完成；已打开当前工作稿，请查看“候选问题清单”处理剩余小节。');return;}
  if(coverage.bodyComplete&&coverage.lengthPending&&!coverage.initialDelivery?.active){airOpenExistingReport(airLengthDeliveryCopy(coverage.lengthDelivery)+' 已打开报告，请查看“篇幅核对”。本次未调用AI。');return;}
  if(coverage.complete){airOpenExistingReport("当前报告已经完整生成，已为你打开报告预览。");return;}
  let tasks=airRebuildPendingGenerationTasks();
  if(!tasks.length&&!coverage.initialDelivery?.active){airOpenExistingReport("没有发现需要继续生成的小节，已为你打开现有报告预览。");return;}
  const mutation=airCaptureReportMutation();
  const initial=window.ReportInitialDeliveryRuntime?.start?await ReportInitialDeliveryRuntime.start({tasks}):null;
  await airGuardReportMutation(mutation);
  if(initial?.active){tasks=initial.tasks.map(t=>({...t,si:t.c.sections.indexOf(t.s)}));aiReportPendingTasks=tasks;}
  const claim=window.ProjectWorkflow?.claimReportGeneration?ProjectWorkflow.claimReportGeneration(projectWorkflow,chapters,{force:false,...(initial?.active?{resumeInitialDeliveryRunId:initial.run.runId}:{})}):{ok:true,lock:{id:"local-"+Date.now()}};
  if(!claim.ok){alert("该项目已有生成任务在运行。请等待完成或刷新查看进度，不会重复启动。");return;}
  aiReportGenerationLockId=claim.lock.id;
  const targetReportVersion=window.ProjectWorkflow?.nextReportVersionNumber?ProjectWorkflow.nextReportVersionNumber(projectWorkflow):(projectWorkflow.reportVersions||[]).length+1;
  if(!aiReportProgressMsg){
    aiReportProgressMsg={role:"assistant",kind:"genProgress",total:coverage.total,done:coverage.generated,failed:0,active:true,stopped:false,targetReportVersion,generationId:"generation-"+Date.now().toString(36)};
    airPush(aiReportProgressMsg);
  }else{
    aiReportProgressMsg.total=coverage.total;aiReportProgressMsg.done=coverage.generated;
    aiReportProgressMsg.active=true;aiReportProgressMsg.stopped=false;
  }
  aiReportStopFlag=false;airSetBusy(true);saveDraft();airSaveState();renderAiReportMsgs();
  try{await airRunGenTasks();}
  catch(e){airPush({role:"assistant",kind:"text",content:"本轮续接暂未完成："+e.message+"。现有正文和原任务已保留，未把缺失小节当作完成。"});}
  finally{
    if(window.ProjectWorkflow?.releaseReportGeneration&&aiReportGenerationLockId){const status=aiReportStopFlag?"paused":(airReportGenerationStatus().complete?"completed":"incomplete");ProjectWorkflow.releaseReportGeneration(projectWorkflow,aiReportGenerationLockId,status);}
    aiReportGenerationLockId=null;saveDraft();airSaveState();airSetBusy(false);
  }
}
async function airOpenExistingReport(message){
  await airRestoreDocPaneIfNeeded();
  if(message)airPush({role:"assistant",kind:"text",content:message});
}
async function aiReportStartGenerate(options){
  options=options||{};
  if(aiReportBusy) return;
  if(!options.force&&typeof airCurrentPartialCandidateBatch==='function'&&airCurrentPartialCandidateBatch()){airOpenExistingReport('旧正文仍在，但本轮更新尚未完成；请在报告预览处理剩余候选。本次没有调用模型，也没有覆盖原稿。');return;}
  if(airGenerationFlowLocked()&&!options.force){airOpenExistingReport("🔒 已有报告正文，原生成向导已锁定；未完成小节请使用续写入口。");return;}
  if(!aiReportParamsConfirmed || !calcResult){ alert("请先完成人工确认并成功生成财务测算，再开始可研生成。"); return; }
  const coverage=airReportGenerationStatus();
  if(coverage.complete&&!options.force){airOpenExistingReport("🔒 已有完整可研报告，系统已直接打开原版预览；本次没有联网检索、没有调用模型，也没有覆盖原报告。");return;}
  const claim=window.ProjectWorkflow?.claimReportGeneration?ProjectWorkflow.claimReportGeneration(projectWorkflow,chapters,{force:!!options.force}):{ok:true,lock:{id:"local-"+Date.now()}};
  if(!claim.ok){
    if(claim.reason==="already_complete")airOpenExistingReport("🔒 已有完整报告，重复生成已被锁阻止，已为你打开原版预览。");
    else alert("该项目已有生成任务在运行。请等待完成或刷新查看进度，不会重复启动。");
    return;
  }
  aiReportGenerationLockId=claim.lock.id;saveDraft();airSaveState();
  airSetBusy(true);
  try{ await aiReportRunGenerate(options); }
  catch(e){ airPush({role:"assistant",kind:"text",content:"可研生成未能启动："+e.message+"。按钮已恢复，可检查参数或稍后重试。"}); }
  finally{
    if(window.ProjectWorkflow?.releaseReportGeneration&&aiReportGenerationLockId){const status=aiReportStopFlag?"paused":(airReportGenerationStatus().complete?"completed":"incomplete");ProjectWorkflow.releaseReportGeneration(projectWorkflow,aiReportGenerationLockId,status);}
    aiReportGenerationLockId=null;saveDraft();airSaveState();airSetBusy(false);
  }
}
async function airRequestFullRegeneration(){
  if(aiReportBusy)return;
  const status=airReportGenerationStatus();if(!status.generated)return aiReportStartGenerate();
  if(chapters.some(c=>(c.sections||[]).some(s=>s.pendingRevision)))return alert('请先接受或拒绝已有候选稿，再启动整篇新工作版本；当前正文和候选均未改动');
  if(!confirm("第一次确认：重新生成会再次消耗模型额度。现有报告会先保存为版本，是否继续？"))return;
  if(!confirm("第二次确认：将重新生成全部未锁定小节；原版可从项目库的报告版本中查看。确定继续？"))return;
  await aiReportStartGenerate({force:true});
}

/* ================= 阶段⑤ 生成：复用 report.js 的 generateSection()（接上流式），实时写入右侧预览面板 ================= */
async function aiReportRunGenerate(options){
  options=options||{};
  let mutation=airCaptureReportMutation();
  const ex = aiReportExtracted || {};
  const sug = aiReportSuggested;
  const domainKey_ = AI_DOMAIN_OF[sug.calcType];
  if(sug.calcType==='gaibao' && airBusinessScenario()==='housing_conversion' && window.GaibaoSectionDataUI){
    await window.GaibaoSectionDataUI.prepare({refresh:true});
    await airGuardReportMutation(mutation);
  }
  await fetchOutlines();
  let logicOutline = null;
  if(window.ReportLogicCore){
    try{ await ReportLogicCore.load(sug.calcType); logicOutline=ReportLogicCore.outline(sug.calcType,{businessScenario:airBusinessScenario()}); }catch(e){}
  }
  await airGuardReportMutation(mutation);
  const hasExistingBody=chapters.some(c=>(c.sections||[]).some(reportHasVisibleBody));
  if(!hasExistingBody&&chapters.some(c=>(c.sections||[]).some(s=>s.pendingRevision)))throw new Error('存在尚未处理的候选稿，原目录和候选均保留；请先处理候选');
  if(!hasExistingBody){if(logicOutline)reportLoadDomainSource(domainKey_,logicOutline);else loadDomain(domainKey_);}
  mutation=airCaptureReportMutation();
  rptCtype = sug.calcType;

  if(!await reportConfirmGenerationLength({initialDelivery:true,force:!!options.force}))return false;
  await airGuardReportMutation(mutation);
  if(window.ResearchUI?.active()){await ResearchUI.flush();await airGuardReportMutation(mutation);}
  if(options.force){
    if(chapters.some(c=>(c.sections||[]).some(s=>s.pendingRevision)))throw new Error('已有候选稿，未启动整篇重生成；请先处理候选');
    if(!window.ProjectWorkflow?.createReportVersion||!ProjectWorkflow.resetCandidateBatchForGeneration)throw new Error('报告版本备份模块未加载，原稿未清空');
    const backup=ProjectWorkflow.createReportVersion(projectWorkflow,chapters,currentReportVersionMeta('重新生成前自动备份'));
    if(!ProjectWorkflow.resetCandidateBatchForGeneration(projectWorkflow,aiReportGenerationLockId,backup?.id))throw new Error('新一轮生成身份核对失败，原稿未清空');
    chapters.filter(c=>c.checked!==false).forEach(c=>(c.sections||[]).forEach(s=>{if(!s.locked){s.content='';s.editedHtml=null;}}));
  }

  const today = new Date().toLocaleDateString("zh-CN");
  const who = (typeof getUser==="function" && getUser()) || "当前用户";
  Object.assign(project, {
    name: ex.projectName || "未命名项目",
    owner: ex.owner || "",
    location: ex.location || "",
    type: sug.calcType==="gaibao"?(AI_GAIBAO_SCENARIO_CN[airBusinessScenario()]||AI_TYPE_CN.gaibao):(AI_TYPE_CN[sug.calcType] || ""),
    businessScenario: sug.calcType==="gaibao"?airBusinessScenario():"",
    // Preserve the registered estimate. Borrowing and a depreciation/construction
    // base are not the project's all-in investment; the cover labels them separately.
    desc: (ex.desc||"") + "\n\n【参数说明】"+(aiReportCalculationMode==='full'?"本报告采用专门财务测算界面核对的全量参数与确定性计算结果":"本报告关键测算参数由系统推荐初值并经人工核对，其他参数沿用已展示的推荐值")+"，经"+who+"于"+today+"确认；如需复核请以导出的《测算说明书》与Excel为准。",
  });
  appMode = "report";
  saveDraft();

  airBuildDocPane();

  const active = chapters.filter(c=>c.checked);
  const tasks = [];
  active.forEach(c=>c.sections.forEach((s,si)=>{if(!reportHasVisibleBody(s))tasks.push({c,s,si});}));
  const initial=window.ReportInitialDeliveryRuntime?.start?await ReportInitialDeliveryRuntime.start({tasks,force:!!options.force}):null;
  await airGuardReportMutation(mutation);
  aiReportPendingTasks = initial?.active?initial.tasks.map(t=>({...t,si:t.c.sections.indexOf(t.s)})):tasks;
  aiReportStopFlag = false;
  aiReportChat=aiReportChat.filter(message=>message.kind!=="genProgress");
  const coverage=airReportGenerationStatus();
  const targetReportVersion=window.ProjectWorkflow?.nextReportVersionNumber?ProjectWorkflow.nextReportVersionNumber(projectWorkflow):(projectWorkflow.reportVersions||[]).length+1;
  aiReportProgressMsg = { role:"assistant", kind:"genProgress", total:coverage.total, done:coverage.generated, failed:0, active:true,targetReportVersion,generationId:"generation-"+Date.now().toString(36) };
  airPush(aiReportProgressMsg);

  await airRunGenTasks();
}

async function airRunGenTasks(){
  const tasks = aiReportPendingTasks || [];
  const p = aiReportProgressMsg;
  await runReportGenerationPool(tasks, async (t)=>{
    const generated=await airGenOneSection(t);
    if(generated){p.done++;saveDraft();airSaveLocalState();}
    renderAiReportMsgs();
  }, reportGenerationConcurrency(tasks.length), ()=>!aiReportStopFlag);
  saveDraft();
  if(window.ReportInitialDeliveryRuntime?.finish){
    const outcome=await ReportInitialDeliveryRuntime.finish({shouldContinue:()=>!aiReportStopFlag,onProgress:state=>{
      p.deliveryPhase=state.phase;p.deliveryReason=state.reason||null;p.additionalCalls=state.additionalCalls;p.paginationPasses=state.paginationPasses;
      const current=airReportGenerationStatus();p.done=current.generated;p.total=current.total;renderAiReportMsgs();
    }});
    if(outcome.active){p.initialDelivery={status:outcome.status,complete:outcome.complete,phase:outcome.phase,reason:outcome.reason,pages:outcome.pages};airBuildDocPane();}
  }
  if(typeof airRefreshLengthDelivery==='function')airRefreshLengthDelivery();

  if(aiReportStopFlag && tasks.length){
    const coverage=airReportGenerationStatus();
    p.done=coverage.generated;p.total=coverage.total;p.active=false;p.stopped=true;
    aiReportPendingTasks=tasks.filter(t=>!reportHasVisibleBody(t.s));
    renderAiReportMsgs();
    if(typeof flushCloudSave==="function")await flushCloudSave();
    await airSaveState();
    return;
  }
  const coverage=airReportGenerationStatus();
  p.done=coverage.generated;p.total=coverage.total;
  aiReportPendingTasks=tasks.filter(t=>!reportHasVisibleBody(t.s));
  p.active=false;p.stopped=!coverage.complete;
  if(coverage.bodyComplete&&coverage.lengthPending){
    if(window.ProjectWorkflow){const version=ProjectWorkflow.createReportVersion(projectWorkflow,chapters,{...currentReportVersionMeta('正文已保存，尚未达到确认篇幅'),lengthDelivery:airLengthDeliveryMeta(coverage.lengthDelivery)});p.reportVersionId=version?.id||null;p.reportVersion=version?.version||null;}
    aiReportChat=aiReportChat.filter(message=>!airIsIncompleteGenerationMessage(message));
    airPush({role:'assistant',kind:'generationIncomplete',content:airLengthDeliveryCopy(coverage.lengthDelivery)});
    airPush({role:'assistant',kind:'deliver'});renderAiReportMsgs();saveDraft();if(typeof flushCloudSave==='function')await flushCloudSave();await airSaveState();return;
  }
  if(!coverage.complete){
    renderAiReportMsgs();
    aiReportChat=aiReportChat.filter(message=>!airIsIncompleteGenerationMessage(message));
    airPush({role:"assistant",kind:"generationIncomplete",content:coverage.initialDelivery?.active?'正文和原任务已保留；'+reportInitialDeliveryReasonCopy(coverage.initialDelivery.reason)+'。本轮还没有完成全部内容和实际页数核对，不会覆盖上一完整版本。':"本轮实际完成 "+coverage.generated+"/"+coverage.total+" 个子标题，仍有 "+coverage.remaining+" 个没有正文，因此不会标记为完成、不会生成完成版，也不会覆盖上一完整版本。"});
    airRepairFlowCards();renderAiReportMsgs();
    saveDraft();if(typeof flushCloudSave==="function")await flushCloudSave();await airSaveState();return;
  }
  aiReportPendingTasks=[];
  aiReportChat=aiReportChat.filter(message=>!airIsIncompleteGenerationMessage(message));
  p.failed=0;
  if(window.ProjectWorkflow){const version=window.ProjectWorkflow.createReportVersion(projectWorkflow,chapters,{...currentReportVersionMeta("AI可研初稿生成完成"),lengthDelivery:typeof airLengthDeliveryMeta==='function'?airLengthDeliveryMeta(coverage.lengthDelivery):null});p.reportVersionId=version&&version.id||null;p.reportVersion=Number(version&&version.version)||p.targetReportVersion||null;}
  renderAiReportMsgs();
  airPush({role:"assistant", kind:"text", content:"🎉 可研报告已经生成啦！已完成 "+(p.total-p.failed)+"/"+p.total+" 个子标题的初稿起草"+(p.failed? "（"+p.failed+" 个失败，可在右侧预览里逐节点「重试」）。":"。")+"\n\n接下来你可以继续和我对话修改测算或报告，也可以点击下方「复核与人工审查」，或者直接给我发送“复核”，我会带你进入复核与签发。"});
  airPush({role:"assistant", kind:"deliver"});
  saveDraft();
  if(typeof flushCloudSave==="function")await flushCloudSave();
  await airSaveState();
}

/* 首次生成(airGenOneSection)和失败重试(airRetrySection)驱动的是同一套"跑generateSection+刷新该节DOM"
   流程，唯一区别是：重试要先清空上一次的失败提示、失败文案不同、成功/失败后的计数联动不同。
   共用这一个核心，两处调用只传各自需要的差异部分，不必维护两份近乎相同的DOM操作代码。 */
async function airDriveSectionGen(chapter, section, si, opts){
  opts = opts || {};
  const initialOwned=window.ReportInitialDeliveryRuntime?.accepts?.(chapter,section)===true;
  const owner=reportCaptureGenerationContext(),mutation=reportCaptureGenerationContext({chapter,section});
  if(section.locked||section.pendingRevision)throw new Error('小节已锁定或已有候选，未重新生成正文');
  const cn = chapter.cn;
  const secId = 'sec_'+cn+'_'+si;
  const secEl = document.getElementById(secId);
  if(secEl){
    airHydratePreviewSection(secEl);
    const body=secEl.querySelector(".body");
    if(body)body.innerHTML=airGenerationSkeletonHtml();
    secEl.dataset.status = "gen";
    secEl.classList.add("gen");secEl.classList.add("pending");
  }
  airUpdateChapterChipStatus(cn);
  let streamTimer=null,streamText="";
  const streamWrite=partial=>{
    streamText=partial;
    if(streamTimer)return;
    streamTimer=setTimeout(()=>{
      streamTimer=null;
      try{reportCheckGenerationContext(mutation);}catch{return;}
      const el=document.getElementById(secId),body=el&&el.querySelector(".body");
      if(body)body.textContent=streamText;
    },50);
  };
  let generated=false;
  try{
    await reportGuardGenerationContext(mutation);
    const text = await generateSection(chapter, section, (partial)=>{
      streamWrite(partial);
    },{autoRepair:!initialOwned&&opts.autoRepair===true});
    await reportGuardGenerationContext(mutation);
    if(!reportHasVisibleBody({content:text}))throw new Error("模型未返回正文，本节没有计入完成");
    reportCheckGeneratedDraft(chapter,section,text);
    if(streamTimer){clearTimeout(streamTimer);streamTimer=null;}
    if(section.editedHtml&&!reportHasVisibleBody({editedHtml:section.editedHtml}))section.editedHtml=null;
    section.content = text;
    delete section.generationFailure;
    if(initialOwned)await ReportInitialDeliveryRuntime.recordGenerated(chapter,section);
    if(secEl){
      secEl.dataset.status = "done";
      secEl.classList.remove("pending"); secEl.classList.remove("gen");
      airRenderCompletedSection(chapter,section,si);
    }
    if(opts.onDone) opts.onDone();
    generated=true;
  }catch(e){
    if(streamTimer){clearTimeout(streamTimer);streamTimer=null;}
    if(initialOwned)await ReportInitialDeliveryRuntime.recordGenerated(chapter,section,{error:e});
    try{reportCheckGenerationContext(owner);}catch{return false;}
    if(String(section.editedHtml||section.content||'')!==mutation.body||!!section.locked!==mutation.locked)return false;
    section.generationFailure={code:e.code||'section-generation-failed',message:String(e.message||'生成失败'),at:new Date().toISOString()};
    if(secEl){
      secEl.dataset.status = "failed";
      secEl.classList.remove("gen");
      secEl.querySelector(".body").innerHTML = '<span style="color:var(--seal-red);">'+(opts.failLabel||"生成失败")+'：'+escapeHtml(e.message)+'</span> '
        +'<button class="air-retry-btn" data-cn="'+cn+'" data-si="'+si+'">重试</button>';
      if(section.pendingRevision)airRenderCompletedSection(chapter,section,si);
    }
    if(opts.onFail) opts.onFail(e);
    saveDraft();airSaveState();
  }
  airUpdateChapterChipStatus(cn);
  return generated;
}

async function airGenOneSection(t){
  return airDriveSectionGen(t.c, t.s, t.si, {
    autoRepair:true,
    onFail: error=>{if(aiReportProgressMsg){aiReportProgressMsg.failed++;(aiReportProgressMsg.failures||(aiReportProgressMsg.failures=[])).push({sectionKey:t.c.name+' / '+t.s.t,code:error?.code||'section-generation-failed',message:String(error?.message||'生成失败')});}},
  });
}

function airFindChapterSection(cn,si){
  // data-* 属性始终返回字符串；兼容历史大纲中使用数字章节编号的项目。
  const chapter=(Array.isArray(chapters)?chapters:[]).find(item=>item&&String(item.cn)===String(cn));
  if(!chapter||!Array.isArray(chapter.sections)||!chapter.sections[si])return null;
  return {chapter,section:chapter.sections[si]};
}

function airCaptureReportMutation(info){
  const research=window.ResearchUI?.active()?ResearchUI.capture('report'):null;
  if(research?!ResearchUI.editable():typeof projectCanEdit==='function'&&!projectCanEdit())throw new Error(research?'当前研究不可编辑':'当前项目无编辑权限');
  return {research,projectId:typeof currentProjectId==='undefined'?null:currentProjectId,chapters,info,pending:info?.section.pendingRevision||null,pendingToken:info?.section.pendingRevision?ProjectWorkflow.candidateToken(info.section.pendingRevision):null,body:info?String(info.section.editedHtml||info.section.content||''):null};
}
function airCheckReportMutation(context){
  const same=context.research?window.ResearchUI?.active()&&ResearchUI.accepts(context.research):!window.ResearchUI?.active()&&(typeof currentProjectId==='undefined'?null:currentProjectId)===context.projectId;
  if(!same||chapters!==context.chapters)throw new Error('项目或研究轮次已切换，旧结果未采用');
  if(context.research?!ResearchUI.editable():typeof projectCanEdit==='function'&&!projectCanEdit())throw new Error(context.research?'当前研究不可编辑':'当前项目无编辑权限');
  if(context.info){
    const {chapter,section}=context.info;
    if(!chapters.includes(chapter)||!chapter.sections.includes(section))throw new Error('小节已变化，旧结果未采用');
    const now=ProjectWorkflow.candidateToken(section.pendingRevision);
    if((section.pendingRevision||null)!==context.pending||JSON.stringify(now)!==JSON.stringify(context.pendingToken)||String(section.editedHtml||section.content||'')!==context.body)throw new Error('正文或候选已变化，旧结果未覆盖新状态');
  }
}
async function airGuardReportMutation(context){
  airCheckReportMutation(context);
  if(context.research)await ResearchUI.guard(context.research);
  airCheckReportMutation(context);
}
function airStoreNewCandidate(info,text,instruction,meta){
  const candidate=ProjectWorkflow.setCandidate(info.section,text,instruction,meta);
  if(!candidate)throw new Error('小节已锁定或已有待审候选，生成结果未覆盖现有内容');
  delete info.section.candidateGenerationFailure;
  return candidate;
}
async function airProposeSectionRevision(args){
  const query=String(args.title),hits=chapters.flatMap(c=>c.sections.map((s,si)=>({c,s,si}))).filter(x=>x.s.t.includes(query)||query.includes(x.s.t));
  if(hits.length!==1)return JSON.stringify({ok:false,error:hits.length?'匹配到多个小节，请说完整标题':'没有找到该小节'});
  const x=hits[0],info={chapter:x.c,section:x.s};
  try{
    const context=airCaptureReportMutation(info);if(x.s.locked||x.s.pendingRevision)throw new Error('该小节已锁定或已有待审候选，请先处理');
    await airGuardReportMutation(context);
    const instruction=String(args.instruction),text=await reviseSection(x.c,x.s,instruction);
    await airGuardReportMutation(context);const candidate=airStoreNewCandidate(info,text,instruction);
    saveDraft();airSaveState();if(aiReportHasDoc)airRefreshSection(x.c.cn,x.si);
    return JSON.stringify({ok:true,status:'candidate_only',quality:candidate.quality,cn:x.c.cn,chapter:x.c.name,si:x.si,title:x.s.t,message:'候选稿已生成，正式正文尚未变化；须检查候选质量及事实差异后人工接受或拒绝'});
  }catch(error){return JSON.stringify({ok:false,error:error.message});}
}

async function airRetrySection(cn, si){
  const info = airFindChapterSection(cn, si);
  if(!info) return;
  await airDriveSectionGen(info.chapter, info.section, si, {
    clearFirst: true,
    failLabel: "仍然失败",
    onDone: ()=>{
      if(aiReportProgressMsg && aiReportProgressMsg.failed>0){ aiReportProgressMsg.failed--; renderAiReportMsgs(); }
      airRefreshLengthDelivery();
      saveDraft();
    },
  });
}

/* ================= 右侧报告预览面板 ================= */
let aiReportSelectionState=null;
var airExpandedCandidateKeys=new Set();
var airCollapsedCandidateKeys=new Set();
var airCandidateRepairsInFlight=new WeakSet();
function airCandidateRepairInstruction(){return '只针对列出的检查问题定向修订；保持原稿的分析深度、论证链、关键数字与风险，保留业务标题层级及全部必要表格。未涉及的问题段落保持不变，不把完整分析改成短摘要，不凑字数或编造事实。';}
function airCandidateKey(chapter,si){return String(chapter.cn)+'_'+Number(si);}
function airToggleCandidatePreview(cn,si,expanded){
  const info=airFindChapterSection(cn,si);if(!info)return;
  const key=airCandidateKey(info.chapter,si);
  if(expanded){airExpandedCandidateKeys.delete(key);airCollapsedCandidateKeys.add(key);}
  else{airExpandedCandidateKeys.add(key);airCollapsedCandidateKeys.delete(key);}
  airRefreshSection(info.chapter.cn,si);
}
function airSectionToolsHtml(chapter,section,si){
  const undo=Array.isArray(section.undoStack)&&section.undoStack.length?'<button type="button" class="air-section-action air-section-undo" data-cn="'+chapter.cn+'" data-si="'+si+'">撤销</button>':'';
  return '<div class="air-section-tools"><button type="button" class="air-section-action air-section-rewrite" data-cn="'+chapter.cn+'" data-si="'+si+'">↻ 重写</button>'
    +'<button type="button" class="air-section-action air-section-revise" data-cn="'+chapter.cn+'" data-si="'+si+'">✎ AI修改</button>'+undo
    +'<span>也可拖选正文中的文字进行局部修改</span></div>';
}
function airTrustBadgeHtml(section){
  if(!window.ReportTrust)return '';
  const p=ReportTrust.buildSectionProfile(section,{hasCalculation:!!(projectWorkflow&&projectWorkflow.currentCalcSnapshotId)}),cls=['stale','missing','pending'].includes(p.status)?'low':'mid';
  return '<button type="button" class="air-trust-badge '+cls+'" title="'+escapeHtml((p.reasons||[]).join('；')||'点击依据徽章查看来源')+'">'+escapeHtml(p.types.map(t=>ReportTrust.TYPE_LABELS[t]).join(' · '))+' · '+escapeHtml(p.grade)+'</button>';
}
function airCandidateHtml(chapter,section,si){
  if(!section.pendingRevision||!window.ProjectWorkflow)return '';
  const candidate=section.pendingRevision,key=airCandidateKey(chapter,si),canAdopt=candidate.allowLogicAdoption!==undefined?candidate.allowLogicAdoption:!!(candidate.logicRevision&&!(section.staleKind==="logic"&&!candidate.logicRevision.localOverride));
  const quality=typeof reportReviewCandidate==='function'?reportReviewCandidate(chapter,section):candidate.quality;
  const origin=ProjectWorkflow.candidateOrigin(candidate,{inputPlanId:candidate.completionInputPlanId&&typeof reportCandidateInputIdentity==='function'?reportCandidateInputIdentity():null,outputPolicyVersion:window.ReportOutputPolicy?.contentVersion});
  const blocked=quality?.status==='blocked'||origin.status!=='current';
  const originHtml='<div class="air-candidate-origin" role="status">'+escapeHtml(origin.status==='current'?'生成计划与当前一致（仍须核对）':origin.status==='stale'?'旧计划候选稿 · 非当前新版':'历史候选稿 · 未核验为当前新版')+(candidate.createdAt?' · 记录时间 '+escapeHtml(String(candidate.createdAt)):'')+'<div>'+escapeHtml(origin.message)+(origin.status!=='current'?'。如需新版，请点击“生成候选稿”，选择范围并勾选“重新生成并保留旧候选历史”。':'')+'</div></div>';
  const expanded=airExpandedCandidateKeys.has(key)||(blocked&&!airCollapsedCandidateKeys.has(key)),busy=airCandidateRepairsInFlight.has(candidate),attrs='data-cn="'+escapeHtml(String(chapter.cn)).replace(/"/g,'&quot;')+'" data-si="'+si+'"';
  const measure=text=>window.ReportCompletionContract?.measure?ReportCompletionContract.measure(String(text||'')).proseCharacters:String(text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'').length;
  const countHtml='<div class="air-candidate-metrics">修改前正文 '+measure(candidate.before)+' 字 · 候选正文 '+measure(candidate.after)+' 字'+(candidate.history?.length?' · 已保留 '+candidate.history.length+' 份旧候选':'')+'；字符数不等于实际排版页数。</div>';
  const issuesHtml=(quality?.issues||[]).length?'<ul>'+quality.issues.map(issue=>'<li>'+escapeHtml(issue.message||issue.code||'待核对问题')+'</li>').join('')+'</ul>':'<div>未发现结构问题；事实、数据和分析仍需人工核对。</div>';
  const repairHtml=blocked&&origin.status==='current'?'<label>本次修订要求（可修改）<textarea class="air-candidate-repair-instruction" rows="3" maxlength="2000" '+(busy?'disabled ':'')+'style="display:block;width:100%;box-sizing:border-box">'+escapeHtml(candidate.repairInstruction||airCandidateRepairInstruction())+'</textarea></label><div>仅在你点击后返修一次；原候选保留，不会自动接受，也不会连续自动精简。</div><button type="button" class="btn ghost" '+(busy?'disabled ':'')+attrs+' onclick="airRepairCandidate(this.dataset.cn,Number(this.dataset.si),this)">'+(busy?'正在按要求返修一次，原候选保留…':'按上述要求返修一次（保留旧候选）')+'</button>':'';
  const qualityHtml='<div class="air-candidate-quality"><b>'+(blocked?'需返修，暂不可接受':quality?.status==='passed'?'结构检查通过，事实仍须人工核对':'待核实；未被认定为成稿达标')+'</b>'+issuesHtml+(candidate.instruction?'<div class="air-candidate-instruction"><b>本稿修订说明：</b>'+escapeHtml(candidate.instruction)+'</div>':'')+(candidate.repairError?'<div role="alert">上次返修未完成：'+escapeHtml(candidate.repairError)+'</div>':'')+repairHtml+'</div>';
  return '<div class="air-section-candidate wf-candidate"><b>AI修改候选稿 · 尚未覆盖正式正文</b>'
    +originHtml+countHtml+qualityHtml
    +'<button type="button" class="btn ghost air-candidate-preview-toggle" '+attrs+' data-expanded="'+expanded+'" aria-expanded="'+expanded+'">'+(expanded?'收起候选稿对比':'展开候选稿对比')+'</button>'
    +(expanded?ProjectWorkflow.simpleDiffHtml(candidate.before,candidate.after):'<div class="air-section-empty-state candidate">候选正文已保留；需要核对时再展开，减少长报告页面卡顿。</div>')
    +'<div class="wf-candidate-actions"><button type="button" class="btn air-candidate-accept" '+(blocked?'disabled ':'')+'data-cn="'+chapter.cn+'" data-si="'+si+'">接受修改</button>'
    +(canAdopt?'<button type="button" class="btn ghost air-candidate-adopt" '+(blocked?'disabled ':'')+'data-cn="'+chapter.cn+'" data-si="'+si+'">接受并采纳为后台逻辑</button>':candidate.logicRevision?'<span>已使用正式后台逻辑，无需再次采纳</span>':'')
    +'<button type="button" class="btn ghost air-candidate-reject" data-cn="'+chapter.cn+'" data-si="'+si+'">拒绝</button></div></div>';
}
function airGenerationSkeletonHtml(){
  return '<span class="skel" style="width:94%"></span><span class="skel" style="width:99%"></span><span class="skel" style="width:70%"></span>';
}
async function airRepairCandidate(cn,si,button){
  const info=airFindChapterSection(cn,si);if(!info||!info.section.pendingRevision)return;
  if(info.section.locked)return alert('本节已锁定，未启动返修');
  if(button?.disabled||airCandidateRepairsInFlight.has(info.section.pendingRevision))return;
  let context;try{context=airCaptureReportMutation(info);}catch(error){return alert(error.message);}
  const candidate=info.section.pendingRevision,candidateToken=ProjectWorkflow.candidateToken(candidate),quality=reportReviewCandidate(info.chapter,info.section);
  const errors=(quality?.issues||[]).filter(i=>i.severity==='error');
  if(!errors.length)return alert('没有需要定向返修的结构问题，请人工核对事实');
  if(errors.some(i=>!i.repairable))return alert('存在缺失事实或必要表格等不可自动修复问题。请先核对材料或修正计划；不会让AI猜测补齐。');
  const input=button?.closest?.('.air-section-candidate')?.querySelector('.air-candidate-repair-instruction');
  const requested=input?input.value:prompt('请确认或填写本次具体修订要求。仅生成一次候选，原稿保留，不会自动接受。',candidate.repairInstruction||airCandidateRepairInstruction());
  if(requested===null)return;
  const instruction=String(requested||'').trim();if(!instruction)return alert('请填写本次修订要求，未启动返修');
  if(instruction.length>2000)return alert('修订要求最多2000字，未启动返修');
  if(!confirm('按上述要求返修一次，保留分析深度、标题层级及必要表格。原候选留存历史，正式正文不变，不会自动接受。继续？'))return;
  airCandidateRepairsInFlight.add(candidate);
  const originalLabel=button?.textContent;if(button){button.disabled=true;button.textContent='正在按要求返修一次，原候选保留…';}if(input)input.disabled=true;
  let replacementContext=null;
  try{
    await airGuardReportMutation(context);
    if(info.section.locked)throw new Error('本节已锁定，未启动返修');
    candidate.repairInstruction=instruction;delete candidate.repairError;
    const text=await reportDurableSectionCall(info.chapter,info.section,'【用户确认的本次修订要求】\n'+instruction+'\n'+airCandidateRepairInstruction()+'\n'+ReportCompletionContract.repairPrompt(quality,candidate.completionContract||info.section.completionContract),'【待返修候选全文】\n'+candidate.after,null,{candidateRepair:candidate});
    await airGuardReportMutation(context);
    if(!ProjectWorkflow.replaceCandidate(info.section,text,'按用户确认要求定向返修一次：'+instruction,{outputPolicyVersion:ReportOutputPolicy.contentVersion,logicRevision:candidate.logicRevision},candidateToken))throw new Error('候选已变化或锁定，后台结果保留，未覆盖');
    delete info.section.candidateGenerationFailure;
    replacementContext=airCaptureReportMutation(info);
    airCollapsedCandidateKeys.delete(airCandidateKey(info.chapter,si));
    const saved=await persistReportDraft();airCheckReportMutation(replacementContext);airSaveState();airRefreshSection(cn,si);
    if(!saved.ok)alert('返修结果尚未保存成功，请勿刷新，重试保存');
  }catch(error){
    let retainedBlocked=false;
    try{
      await airGuardReportMutation(context);
      if(info.section.locked)throw new Error('本节已锁定，返修结果未覆盖');
      if(error.code==='REPORT_CANDIDATE_QUALITY_BLOCKED'&&String(error.candidateText||'').trim()){
        const next=ProjectWorkflow.replaceCandidate(info.section,error.candidateText,'按用户确认要求定向返修一次：'+instruction,{outputPolicyVersion:ReportOutputPolicy.contentVersion,logicRevision:candidate.logicRevision},candidateToken);
        if(!next)throw new Error('候选已变化或锁定，返修结果未覆盖');
        if(error.candidateContract)next.completionContract=ProjectWorkflow.clone(error.candidateContract);
        if(error.resultQuality){next.serverQuality=ProjectWorkflow.clone(error.resultQuality);next.quality=ProjectWorkflow.clone(error.resultQuality);}
        delete info.section.candidateGenerationFailure;
        next.repairInstruction=instruction;next.repairError=String(error.message||error);
        retainedBlocked=true;
        airCollapsedCandidateKeys.delete(airCandidateKey(info.chapter,si));
        replacementContext=airCaptureReportMutation(info);saveDraft();airSaveState();
        const saved=await persistReportDraft();airCheckReportMutation(replacementContext);airRefreshSection(cn,si);
        if(!saved.ok)alert('未通过检查的新返修候选尚未保存成功，请勿刷新，重试保存');
      }else{candidate.repairError=String(error.message||error);saveDraft();airSaveState();}
    }catch(_){}
    alert((retainedBlocked?'本次返修仍未通过检查，新稿及旧候选历史均已保留，可展开核对；正式正文未改：':replacementContext?'返修新候选及旧候选历史已保留在当前页面，但保存未完成，请勿刷新并重试保存：':'候选返修未完成，正式正文未被自动覆盖；原候选保留：')+error.message);
  }
  finally{airCandidateRepairsInFlight.delete(candidate);if(input?.isConnected)input.disabled=false;if(button?.isConnected){button.disabled=false;button.textContent=originalLabel||'按上述要求返修一次（保留旧候选）';}try{airCheckReportMutation(replacementContext||context);airRefreshSection(cn,si);}catch(_){}}
}
function airEmptySectionBodyHtml(section,chapter,si){
  if(section&&section.pendingRevision)return '<div class="air-section-empty-state candidate">候选稿已生成，等待接受后成为当前工作稿。请在下方查看并接受或拒绝。</div>';
  if(section?.generationFailure){
    chapter=chapter||(typeof chapters==='undefined'?[]:chapters).find(c=>c.sections.includes(section));si=si??chapter?.sections.indexOf(section);
    return '<div class="air-section-empty-state" role="status">生成失败：'+escapeHtml(section.generationFailure.message)+(chapter?' <button class="air-retry-btn" data-cn="'+escapeHtml(String(chapter.cn))+'" data-si="'+si+'">只重试本节</button>':'')+'</div>';
  }
  if(section&&section.staleKind==="logic"&&section.syncStatus==="stale")return '<div class="air-section-empty-state">本节受最新逻辑影响，尚未生成候选稿；可点击上方“生成受影响候选稿”。</div>';
  return '<div class="air-section-empty-state">本节尚未生成正文。</div>';
}
function airRenderCompletedSection(chapter,section,si){
  const el=document.getElementById('sec_'+chapter.cn+'_'+si);if(!el)return;
  const ready=reportHasVisibleBody(section),hasCandidate=!!section.pendingRevision;
  el.dataset.status=ready?'done':hasCandidate?'candidate':section.generationFailure?'failed':'pending';el.classList.toggle('pending',!ready);el.classList.remove('gen');
  // The authoritative section is in chapters, never in this preview placeholder.
  // Late generation results remain visible when the section is brought on screen.
  if(el.dataset.airDeferred==='1')return;
  const title=el.querySelector('h4');if(title){title.querySelector('.air-trust-badge')?.remove();title.querySelector('.done-stamp')?.remove();title.querySelector('.air-candidate-stamp')?.remove();if(ready){title.insertAdjacentHTML('beforeend','<span class="done-stamp">已拟</span>');title.insertAdjacentHTML('beforeend',airTrustBadgeHtml(section));}else if(hasCandidate)title.insertAdjacentHTML('beforeend','<span class="air-candidate-stamp">候选待确认</span>');}
  const tools=el.querySelector('.air-section-tools');
  if(ready){if(tools)tools.outerHTML=airSectionToolsHtml(chapter,section,si);else el.querySelector('.air-section-material')?.insertAdjacentHTML('afterend',airSectionToolsHtml(chapter,section,si));}else tools?.remove();
  const body=el.querySelector('.body');if(body)body.innerHTML=ready?airSectionPreviewHtml(chapter,section,si):airEmptySectionBodyHtml(section,chapter,si);
  el.querySelector(':scope > .rpt-logic-note')?.remove();if(ready||hasCandidate)el.querySelector('h4')?.insertAdjacentHTML('afterend',renderSectionLogicHtml(chapter,section,true));
  el.querySelector('.air-section-candidate')?.remove();
  if(body)body.insertAdjacentHTML('afterend',airCandidateHtml(chapter,section,si));
}
function airRefreshSection(cn,si){const info=airFindChapterSection(cn,si);if(info)airRenderCompletedSection(info.chapter,info.section,si);}
function airHideSelectionAction(){document.getElementById('airSelectionAction')?.remove();aiReportSelectionState=null;}
function airHandleTextSelection(e){
  if(e.target.closest('button,input,textarea,.wf-candidate'))return;
  setTimeout(()=>{
    const sel=window.getSelection();if(!sel||sel.isCollapsed){airHideSelectionAction();return;}
    const text=sel.toString().trim();if(text.length<2){airHideSelectionAction();return;}
    const node=sel.anchorNode&&sel.anchorNode.nodeType===3?sel.anchorNode.parentElement:sel.anchorNode;
    const body=node&&node.closest?node.closest('.section-block .body'):null;
    const block=body&&body.closest('.section-block');if(!block||!block.id.startsWith('sec_')){airHideSelectionAction();return;}
    const m=block.id.match(/^sec_(.+)_(\d+)$/);if(!m)return;
    const rect=sel.getRangeAt(0).getBoundingClientRect();airHideSelectionAction();
    aiReportSelectionState={cn:m[1],si:+m[2],text:text.slice(0,4000)};
    const btn=document.createElement('button');btn.id='airSelectionAction';btn.type='button';btn.className='air-selection-edit';btn.textContent='✎ AI修改选中文字';
    btn.onmousedown=event=>event.preventDefault();
    btn.onclick=()=>{const st=aiReportSelectionState;if(!st)return;airHideSelectionAction();airOpenRevisionModal(st.cn,st.si,st.text);};
    btn.style.left=Math.max(8,Math.min(window.innerWidth-180,rect.left+rect.width/2-75))+'px';btn.style.top=Math.max(8,rect.top-40)+'px';document.body.appendChild(btn);
  },0);
}
async function airRewriteSection(cn,si,btn){
  const info=airFindChapterSection(cn,si);if(!info||!window.ProjectWorkflow)return;
  if(btn.disabled)return;
  btn.disabled=true;const old=btn.textContent;btn.textContent='重写中…';
  try{const context=airCaptureReportMutation(info);if(info.section.locked||info.section.pendingRevision)throw new Error('请先处理已有候选稿或解除本节锁定');await airGuardReportMutation(context);const text=await generateSection(info.chapter,info.section);await airGuardReportMutation(context);airStoreNewCandidate(info,text,'重写本节',{logicRevision:reportLogicRevision(info.chapter,info.section,'根据现有逻辑重新生成本节')});saveDraft();airSaveState();airRefreshSection(cn,si);}
  catch(e){alert('重写失败：'+e.message);}finally{btn.disabled=false;btn.textContent=old;}
}
function airOpenRevisionModal(cn,si,selected){
  const info=airFindChapterSection(cn,si);if(!info)return;document.getElementById('airRevisionModal')?.remove();
  const partial=!!selected,preview=partial?'<div class="air-revision-selection"><b>已选择文字</b><div>'+escapeHtml(selected)+'</div></div>':'';
  document.body.insertAdjacentHTML('beforeend','<div class="air-modal-overlay" id="airRevisionModal"><div class="air-modal-card air-revision-modal">'
    +'<div class="air-modal-head"><div><b>'+(partial?'局部AI修改':'整节AI修改')+' · '+escapeHtml(info.section.t)+'</b><span>'+(partial?'只替换选中文字，完整正文先保持不变。':'按要求生成完整候选稿，接受后才覆盖正文。')+'</span></div><button type="button" class="air-modal-close" id="airRevisionClose">×</button></div>'
    +'<div class="air-revision-body">'+preview+'<label>修改要求<textarea id="airRevisionInstruction" rows="4" placeholder="例如：压缩表达、加强论证、改为正式公文语气">'+(partial?'在保持事实和数字不变的前提下，使这段文字更准确、正式、简洁。':'')+'</textarea></label><div class="air-revision-output" id="airRevisionOutput"></div></div>'
    +'<div class="air-modal-actions"><button type="button" class="btn ghost" id="airRevisionCancel">取消</button><button type="button" class="btn" id="airRevisionSubmit">生成候选稿</button></div></div></div>');
  const modal=document.getElementById('airRevisionModal'),close=()=>modal.remove();
  document.getElementById('airRevisionClose').onclick=close;document.getElementById('airRevisionCancel').onclick=close;
  document.getElementById('airRevisionSubmit').onclick=()=>airRunRevision(cn,si,selected);document.getElementById('airRevisionInstruction').focus();
}
async function airRunRevision(cn,si,selected){
  const info=airFindChapterSection(cn,si),btn=document.getElementById('airRevisionSubmit'),input=document.getElementById('airRevisionInstruction'),out=document.getElementById('airRevisionOutput');
  if(!info||!btn||!input||btn.disabled)return;const instruction=input.value.trim();if(!instruction){input.focus();return;}
  btn.disabled=true;btn.textContent='生成中…';if(out)out.textContent='AI正在形成候选稿…';
  try{
    const context=airCaptureReportMutation(info);if(info.section.locked||info.section.pendingRevision)throw new Error('请先处理已有候选稿或解除本节锁定');await airGuardReportMutation(context);
    let candidate;
    if(selected){
      const replacement=await reviseSectionExcerpt(info.chapter,info.section,selected,instruction,partial=>{if(out)out.textContent=partial;});
      await airGuardReportMutation(context);
      const contract=ProjectWorkflow.generatedContract(info.section,replacement),inputPlanId=ProjectWorkflow.generatedInputPlanId(info.section,replacement);
      if(!contract||!inputPlanId||inputPlanId!==reportCandidateInputIdentity())throw Error('局部修改缺少有效的本次生成凭据，未创建候选，请重试');
      const current=info.section.editedHtml?blocksToSource(info.section.editedHtml):(info.section.content||'');
      const merged=ProjectWorkflow.replaceSelectedText(current,selected,replacement);if(!merged.ok)throw new Error(merged.error);candidate=merged.text;
      ProjectWorkflow.rememberGeneratedContract(info.section,candidate,contract,{completionInputPlanId:inputPlanId,completionFinancialSource:ProjectWorkflow.generatedFinancialSource(info.section,replacement)});
    }else candidate=await reviseSection(info.chapter,info.section,instruction,partial=>{if(out)out.textContent=partial;});
    await airGuardReportMutation(context);
    airStoreNewCandidate(info,candidate,(selected?'局部修改：':'整节修改：')+instruction,{logicRevision:reportLogicRevision(info.chapter,info.section,instruction)});saveDraft();airSaveState();document.getElementById('airRevisionModal')?.remove();airRefreshSection(cn,si);
    try{fetch('/api/revlog',{method:'POST',headers:Object.assign({'Content-Type':'application/json'},authHeaders()),body:JSON.stringify({chapter:info.chapter.name,section:info.section.t,instruction,scope:selected?'selection':'section'})});}catch(e){}
  }catch(e){if(out)out.innerHTML='<span style="color:var(--seal-red)">修改失败：'+escapeHtml(e.message)+'</span>';btn.disabled=false;btn.textContent='生成候选稿';}
}
async function airResolveRevision(cn,si,action){
  const info=airFindChapterSection(cn,si);if(!info||!window.ProjectWorkflow)return;
  try{await airGuardReportMutation(airCaptureReportMutation(info));}catch(error){return alert(error.message);}
  const scope=airCaptureReportMutation();let revision=null;
  if(info.section.locked)return alert('本节已锁定，未修改正文或候选稿');
  if(action==='accept'||action==='adopt'){
    revision=info.section.pendingRevision?.logicRevision;
    reportReviewCandidate(info.chapter,info.section);
    const quality=ProjectWorkflow.refreshCandidateQuality(info.section);
    if(quality?.status==='unverified'&&!confirm('该候选仍有待核实项：'+(quality.issues||[]).map(x=>x.message).join('；')+'。机械检查不代表事实认证。请核对原稿与候选的数字、表格后再接受，是否继续？'))return;
    if(!ProjectWorkflow.acceptCandidate(info.section)){airRefreshSection(cn,si);return alert('候选稿未被接受：小节可能已锁定，或成稿检查未通过。原文和候选均保留，请查看检查结果。');}
    ProjectWorkflow.createReportVersion(projectWorkflow,chapters,currentReportVersionMeta('在AI可研预览接受AI修改'));
  }
  else if(action==='reject')ProjectWorkflow.rejectCandidate(info.section);
  else if(action==='undo'){if(!ProjectWorkflow.undoSection(info.section))return;ProjectWorkflow.createReportVersion(projectWorkflow,chapters,currentReportVersionMeta('在AI可研预览撤销修改'));}
  try{
    const saved=await persistReportDraft();
    airCheckReportMutation(scope);airSaveState();airRefreshSection(cn,si);airApplyDocMaterialStatuses();
    if(!saved.ok){alert("当前修改尚未保存成功，请勿刷新或关闭页面。点击顶部保存状态重试。");return;}
    if(action==='adopt'){try{const result=await adoptReportLogicRevision(info.chapter,info.section,revision);alert(result.message);}catch(error){alert('正文已接受并保存，但逻辑采纳失败：'+error.message);}}
  }catch(error){alert('修改后保存或页面身份校验未完成：'+error.message+'。未继续采纳逻辑，请确认原项目保存状态。');}
}
let airAcceptCandidatesBusy=false;
let airAcceptCandidatesProgress=null;
let airAcceptCandidatesProgressContext=null;
function airAcceptCandidatesProgressVisible(){
  const scope=airAcceptCandidatesProgressContext;
  if(!scope)return false;
  return scope.chapters===chapters&&(scope.research?window.ResearchUI?.active()&&ResearchUI.accepts(scope.research):!window.ResearchUI?.active()&&(typeof currentProjectId==='undefined'?null:currentProjectId)===scope.projectId);
}
function airShowAcceptCandidatesProgress(message){
  airAcceptCandidatesProgress=message;
  // A detached/broken preview must never prevent accepting work from being saved.
  try{
    const bar=typeof document==='undefined'?null:document.getElementById('airDocPane')?.querySelector?.('.air-doc-logicbar');
    if(bar)bar.outerHTML=airDocLogicBarHtml();
    return true;
  }catch(error){return false;}
}
function airAcceptCandidatesYield(){return new Promise(resolve=>setTimeout(resolve,0));}
function airCandidateBatchSummary(rows){
  rows=rows||chapters.filter(c=>c.checked!==false).flatMap(c=>(c.sections||[]).map((s,si)=>({c,s,si})));
  const summary={pending:0,eligible:0,blocked:0,locked:0,failed:0,problems:[]};
  rows.forEach(({c,s,si})=>{
    const candidate=s.pendingRevision,quality=candidate?.quality;
    if(candidate){summary.pending++;if(s.locked)summary.locked++;else if(quality?.status==='blocked')summary.blocked++;else summary.eligible++;}
    if(s.candidateGenerationFailure)summary.failed++;
    if(!s.candidateGenerationFailure&&(!candidate||(!s.locked&&quality?.status!=='blocked')))return;
    const serverIssues=candidate?.serverQuality?.issues||[];
    const issues=[...(s.candidateGenerationFailure?[{...s.candidateGenerationFailure,checkSource:'本轮生成失败'}]:[]),...(quality?.issues||[]).filter(issue=>issue.severity==='error').map(issue=>({...issue,checkSource:serverIssues.some(prior=>prior.code===issue.code&&prior.message===issue.message)?'生成时检查（原记录保留）':'当前检查'}))];
    if(s.locked&&candidate)issues.unshift({code:'candidate-locked',message:'本节已锁定；候选和原文保持不变。',checkSource:'锁定状态'});
    if(!issues.length)issues.push({code:'candidate-quality-blocked',message:'候选未通过检查，请打开本节查看检查结果；原文和候选均保留。'});
    summary.problems.push({cn:c.cn,si:si??c.sections.indexOf(s),title:c.name+' / '+s.t,issues:Array.from(new Map(issues.map(issue=>[(issue.code||'')+'|'+issue.message,issue])).values())});
  });
  const inherited=window.ProjectWorkflow?.currentCandidateBatchAcceptance?.(projectWorkflow,chapters);
  for(const problem of inherited?.problems||[]){
    if(summary.problems.some(row=>row.title===problem.sectionKey))continue;
    const c=chapters.find(c=>c.checked!==false&&(c.sections||[]).some(s=>c.name+' / '+s.t===problem.sectionKey));
    const si=c?c.sections.findIndex(s=>c.name+' / '+s.t===problem.sectionKey):-1;
    summary.problems.push({cn:c?.cn,si,title:problem.sectionKey,issues:c?.sections[si]?.pendingRevision?[{code:'candidate-awaiting-acceptance',message:'已有新的候选稿，仍待你核对并接受；尚未计为本轮完成。'}]:(problem.issues?.length?problem.issues:[{code:'candidate-update-unresolved',message:'本轮更新仍未确认，旧正文保留。'}])});
  }
  return summary;
}
function airCandidateProblemListHtml(){
  const summary=airCandidateBatchSummary();if(!summary.problems.length)return '';
  const attr=value=>escapeHtml(String(value??'')).replace(/"/g,'&quot;');
  return '<details class="air-candidate-problems" open style="flex-basis:100%;width:100%;padding:8px 0"><summary>候选问题清单 · '+summary.problems.length+' 节待处理（正文与候选均保留）</summary><p>以下小节没有完成本轮更新。可接受的其他小节可先接受，但这不代表整篇新报告已经完成。</p><ol>'+summary.problems.map(row=>'<li><button type="button" class="air-doc-tool air-candidate-issue-locate" data-cn="'+attr(row.cn)+'" data-si="'+row.si+'">定位：'+escapeHtml(row.title)+'</button><ul>'+row.issues.map(issue=>'<li>'+(issue.checkSource?'['+escapeHtml(issue.checkSource)+'] ':'')+escapeHtml(issue.message||issue.code||'请核对本节')+'</li>').join('')+'</ul></li>').join('')+'</ol></details>';
}
function airLocateCandidateIssue(cn,si){
  const info=airFindChapterSection(cn,si);if(!info)return;
  const key=airCandidateKey(info.chapter,si);airExpandedCandidateKeys.add(key);airCollapsedCandidateKeys.delete(key);
  const el=document.getElementById('sec_'+info.chapter.cn+'_'+si);if(!el)return;
  airHydratePreviewSection(el);airRefreshSection(info.chapter.cn,si);el.scrollIntoView({behavior:'smooth',block:'start'});
}
async function airAcceptAllCandidates(){
  if(airAcceptCandidatesBusy)return;
  if(!window.ProjectWorkflow?.acceptAllCandidates)return;
  airAcceptCandidatesBusy=true;
  let accepted=0;
  try{
  const context=airCaptureReportMutation();
  airAcceptCandidatesProgressContext=context;
  const rows=chapters.filter(c=>c.checked!==false).flatMap(c=>(c.sections||[]).filter(s=>s.pendingRevision).map(s=>({c,s,locked:!!s.locked,context:airCaptureReportMutation({chapter:c,section:s})})));
  const check=()=>{
    airCheckReportMutation(context);
    const now=chapters.filter(c=>c.checked!==false).flatMap(c=>c.sections||[]).filter(s=>s.pendingRevision);
    if(now.length!==rows.length||rows.some(row=>!now.includes(row.s)||!!row.s.locked!==row.locked))throw new Error('候选范围或锁定状态已变化，请重新确认；原稿与候选保留');
    rows.forEach(row=>airCheckReportMutation(row.context));
  };
  airShowAcceptCandidatesProgress('正在核查候选稿 0/'+rows.length+'；原稿保留，请勿刷新');
  await airAcceptCandidatesYield();await airGuardReportMutation(context);check();
  // Batch-local plan only: never cache across project/round or rule changes.
  const plan=window.ReportCompletionContract&&typeof reportCompletionPlan==='function'?reportCompletionPlan():null;
  for(let i=0;i<rows.length;i++){
    const {c,s}=rows[i];reportReviewCandidate(c,s,plan);
    if(!window.ReportCompletionContract)ProjectWorkflow.refreshCandidateQuality(s);
    if((i+1)%4===0||i===rows.length-1){
      airShowAcceptCandidatesProgress('正在核查候选稿 '+(i+1)+'/'+rows.length+'；原稿保留，请勿刷新');
      await airAcceptCandidatesYield();check();
    }
  }
  const pending=rows.map(row=>row.s);
  const locked=pending.filter(s=>s.locked).length,blocked=pending.filter(s=>!s.locked&&s.pendingRevision.quality?.status==='blocked').length;
  const eligible=pending.filter(s=>!s.locked&&s.pendingRevision.quality?.status!=='blocked'),unverified=eligible.filter(s=>s.pendingRevision.quality?.status!=='passed').length;
  const batchSummary=airCandidateBatchSummary(),problems=batchSummary.problems,problemText=problems.length?'\n\n未完成更新的小节（原文保留，完整原因见“候选问题清单”）：\n'+problems.map(row=>row.title+'：'+(row.issues[0]?.message||'请核对本节')).join('\n'):'';
  const projectedLength=typeof airReportLengthDelivery==='function'?airReportLengthDelivery(new Set(eligible)):null;
  const projectedText=projectedLength?.applicable?'\n\n接受后预计正文 '+projectedLength.actual+' 字 / 确认目标 '+projectedLength.target+' 字。'+(projectedLength.status==='within-range'?'篇幅在确认范围内，内容仍须核对。':'仍未达到确认篇幅；接受有用正文不等于整篇达标。'):'';
  if(!eligible.length){airShowAcceptCandidatesProgress(null);return alert((pending.length?'当前没有可接受的候选稿：'+locked+' 个已锁定，'+blocked+' 个未通过成稿检查。原稿和候选均保留。':'当前没有待确认的候选稿。')+problemText);}
  if(!confirm('将一次接受 '+eligible.length+' 个候选稿并更新当前工作稿；'+blocked+' 个未通过检查、'+locked+' 个锁定候选保持不变。'+(batchSummary.failed?batchSummary.failed+' 节本轮生成失败，原稿与已有候选均保留。':'')+(problems.length?'这是部分更新，未通过小节仍保留旧正文，整篇本轮更新尚未完成。':'')+(unverified?'其中 '+unverified+' 个仍有待核实项，须核对数字与表格差异。':'')+'机械检查不代表事实认证。是否继续？'+problemText+projectedText)){airShowAcceptCandidatesProgress(null);return;}
  await airGuardReportMutation(context);check();
  if(plan&&reportCompletionPlan().planId!==plan.planId)throw new Error('成稿规则或项目资料已变化，请重新核查；原稿与候选保留');
  airShowAcceptCandidatesProgress('正在接受 '+eligible.length+' 个候选稿；请勿重复点击或刷新');
  const result=ProjectWorkflow.acceptAllCandidates(chapters);
  accepted=result.accepted;
  const remainder=airCandidateBatchSummary(),unresolved=remainder.problems.length,reason=(unresolved?'部分更新：':'')+'批量接受 '+result.accepted+' 个候选稿'+(unresolved?'，'+unresolved+' 节仍保留旧稿，整篇本轮更新尚未完成':'');
  const inherited=ProjectWorkflow.currentCandidateBatchAcceptance?.(projectWorkflow,chapters);
  const batchMeta={schemaVersion:1,status:unresolved?'partial':'scope-updated',startedAt:inherited?.startedAt||new Date().toISOString(),accepted:result.accepted,requested:rows.length,blocked:result.blocked||0,locked:result.locked||0,failed:remainder.failed,unresolved,problems:remainder.problems.map(row=>({sectionKey:row.title,issues:row.issues.map(issue=>({code:issue.code||null,message:String(issue.message||''),checkSource:issue.checkSource||null}))})),resolvedSections:inherited?.resolvedSections||[]};
  const version=result.accepted?ProjectWorkflow.createReportVersion(projectWorkflow,chapters,{...currentReportVersionMeta(reason),candidateBatchAcceptance:batchMeta,...(typeof airLengthDeliveryMeta==='function'?{lengthDelivery:airLengthDeliveryMeta(airReportLengthDelivery())}:{})}):null;
  airShowAcceptCandidatesProgress('已接受 '+accepted+' 个候选稿，正在保存；请勿刷新');
  // Start durable persistence before rendering; preview errors must not discard the save.
  const saving=persistReportDraft().catch(error=>({ok:false,local:false,remote:false,error}));
  let previewError=null;
  try{airSaveState();airBuildDocPane();}catch(error){previewError=error;}
  const saved=await saving;airCheckReportMutation(context);
  if(!saved.ok){airShowAcceptCandidatesProgress('已接受 '+accepted+' 个，但尚未保存成功；请勿刷新，点击顶部保存状态重试');alert("已在当前页面接受 "+result.accepted+" 个候选稿，但本机和项目库均未保存成功！请勿刷新或关闭页面。点击顶部保存状态可重试保存；当前正文和版本仍保留在页面中。");return;}
  airShowAcceptCandidatesProgress('已接受 '+accepted+' 个候选稿'+(unresolved?'，'+unresolved+' 节仍保留旧稿，本轮更新未完成':'')+' · '+(saved.remote?'项目库已保存':'本机已保存，项目库未同步'));
  alert("已批量接受 "+result.accepted+" 个候选稿"+(version?"，并保存为报告第"+version.version+"版，可在右上角“查看版本”进入":"")+(saved.remote?"（项目库已确认保存）":"（本机已保存，项目库未同步；请使用此浏览器恢复）")+(result.locked?"；"+result.locked+" 个锁定候选稿保持不变":"")+(result.blocked?"；"+result.blocked+" 个未通过检查的候选保留待返修":"")+(unresolved?'。这是部分更新，不是整篇新版完成；请查看上方“候选问题清单”，定位后只处理未通过小节':'')+(previewError?'；预览未更新，可在保存确认后重新打开报告':'')+"。");
  }catch(error){airShowAcceptCandidatesProgress(accepted?'已接受 '+accepted+' 个，请核对原项目保存状态；未继续操作':'核查中止，原稿与候选保留：'+error.message);alert((accepted?'正文已接受，保存或页面状态未能完成，请核对原项目保存状态：':'候选稿未能完成接受：')+error.message);}finally{airAcceptCandidatesBusy=false;airShowAcceptCandidatesProgress(airAcceptCandidatesProgress);}
}
function airFallbackSectionLogic(info){
  return {id:"project-"+info.chapter.cn+"-"+info.si,sourceNo:"",title:info.section.t,requiredSources:"按本节论证需要取得项目事实、测算结果和适用依据",sourceKinds:[],dataRequirement:null,writingLogic:"按本节标题、项目事实和已核实依据完成论证",outputForm:"文字",missingPolicy:"资料缺失时标注待补，不得虚构",changeReason:""};
}
function airEnsureEditableLogicSnapshot(info,snapshot){
  const copy=window.ReportWritingPolicy?ReportWritingPolicy.snapshot(snapshot):Object.assign({},snapshot||{}),rules=Array.isArray(copy.rules)?copy.rules.slice():[];
  if(!rules.length)rules.push(airFallbackSectionLogic(info));
  copy.rules=rules;return copy;
}
async function airOpenSectionLogicEditor(cn,si){
  const info=airFindChapterSection(cn,si);if(!info)return;
  info.si=si;
  if(window.ReportLogicCore){try{await ReportLogicCore.load(calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent");}catch(error){alert("生成逻辑加载失败："+error.message);return;}}
  const backendRules=window.ReportLogicCore?ReportLogicCore.match(calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",info.chapter.name,info.section.t,{projectText:[project.name,project.type,project.location,project.desc].filter(Boolean).join(" "),businessScenario:airBusinessScenario()}):[];
  const snapshot=airEnsureEditableLogicSnapshot(info,info.section.logicSnapshot?.localOverride?info.section.logicSnapshot:reportSectionLogicSnapshot(info.chapter,info.section,backendRules));
  document.getElementById("airSectionLogicModal")?.remove();
  const logicEsc=value=>escapeHtml(String(value??'')).replace(/"/g,'&quot;');
  const rows=(snapshot.rules||[]).map((rule,index)=>'<div class="air-logic-edit-row" data-index="'+index+'"><b>'+(rule.sourceNo?'第'+logicEsc(rule.sourceNo)+'项':'逻辑'+(index+1))+' · '+logicEsc(rule.title||info.section.t)+'</b><label>生成方法<textarea class="air-logic-writing" rows="4">'+logicEsc(rule.writingLogic||'')+'</textarea></label><label>输出形式<input class="air-logic-output" value="'+logicEsc(rule.outputForm||'文字')+'"></label></div>').join("");
  document.body.insertAdjacentHTML("beforeend",'<div class="air-modal-overlay" id="airSectionLogicModal"><div class="air-modal-card air-section-logic-modal"><div class="air-modal-head"><div><b>调整本节生成逻辑 · '+escapeHtml(info.section.t)+'</b><span>仅作用于当前项目和本小节。保存后可生成候选稿，但不会直接改后台规则，也不会进入下载的 Word。</span></div><button type="button" class="air-modal-close">×</button></div><div class="air-logic-edit-list">'+(rows||'<p>本节暂未匹配到可编辑规则。</p>')+'</div><div class="air-enhance-guard">安全边界：这里先形成项目级临时逻辑；正文须人工接受。若以后选择“接受并采纳为后台逻辑”，仍需通过自动评测与管理员权限。</div><div class="air-modal-actions"><button type="button" class="btn ghost air-logic-reset">恢复后台逻辑</button><button type="button" class="btn ghost air-modal-close">取消</button><button type="button" class="btn air-logic-save">仅保存逻辑</button><button type="button" class="btn air-logic-generate">保存并生成候选稿</button></div></div></div>');
  const modal=document.getElementById("airSectionLogicModal"),close=()=>modal?.remove();
  modal.querySelectorAll(".air-modal-close").forEach(button=>button.onclick=close);
  modal.querySelector(".air-logic-reset").onclick=async()=>{try{await airGuardReportMutation(airCaptureReportMutation(info));if(info.section.locked)throw new Error('本节已锁定');info.section.logicSnapshot=reportSectionLogicSnapshot(info.chapter,info.section,backendRules);saveDraft();airSaveState();close();airRefreshSection(cn,si);}catch(error){alert(error.message);}};
  modal.querySelector(".air-logic-save").onclick=()=>airSaveSectionLogicEditor(info,cn,si,false);
  modal.querySelector(".air-logic-generate").onclick=()=>airSaveSectionLogicEditor(info,cn,si,true);
}
async function airSaveSectionLogicEditor(info,cn,si,generateCandidate){
  const modal=document.getElementById("airSectionLogicModal");if(!modal)return;
  const button=modal.querySelector(generateCandidate?'.air-logic-generate':'.air-logic-save');if(button.disabled)return;
  let context;try{context=airCaptureReportMutation(info);if(info.section.locked||(generateCandidate&&info.section.pendingRevision))throw new Error('请先处理已有候选稿或解除本节锁定');button.disabled=true;await airGuardReportMutation(context);}catch(error){button.disabled=false;return alert(error.message);}
  const base=airEnsureEditableLogicSnapshot(Object.assign({si},info),reportSectionLogicSnapshot(info.chapter,info.section)),rules=[...modal.querySelectorAll(".air-logic-edit-row")].map((row,index)=>Object.assign({},base.rules?.[index]||{}, {writingLogic:row.querySelector(".air-logic-writing").value.trim(),outputForm:row.querySelector(".air-logic-output").value.trim()||"文字",changeReason:"当前项目人工调整"}));
  if(!rules.length){button.disabled=false;return alert("本节暂未匹配到生成逻辑，不能保存。");}
  info.section.logicSnapshot=Object.assign({},base,{rules,localOverride:true,updatedAt:new Date().toISOString(),changeReason:"当前项目人工调整"});
  saveDraft();airSaveState();
  if(!generateCandidate){modal.remove();airRefreshSection(cn,si);return;}
  button.textContent="正在生成候选稿…";
  try{
    const text=await generateSection(info.chapter,info.section);
    await airGuardReportMutation(context);
    airStoreNewCandidate(info,text,"按项目级生成逻辑重新起草",{logicRevision:info.section.logicSnapshot});
    saveDraft();airSaveState();modal.remove();airRefreshSection(cn,si);
  }catch(error){button.disabled=false;button.textContent="保存并生成候选稿";alert("候选稿生成失败："+error.message);}
}
function airCandidateImpactRows(){
  return chapters.filter(c=>c.checked!==false).flatMap(c=>(c.sections||[]).map((s,si)=>({c,s,si}))).filter(x=>window.ReportOutputPolicy?.needsContentReview(x.s)||(x.s.staleKind==="logic"&&(x.s.syncStatus==="stale"||x.s.syncStatus==="locked-stale")));
}
function airReportLogicImpactSummary(){
  const rows=airCandidateImpactRows();
  return {total:rows.length,unlocked:rows.filter(x=>!x.s.locked&&x.s.syncStatus!=="locked-stale"&&!x.s.pendingRevision).length,locked:rows.filter(x=>x.s.locked||x.s.syncStatus==="locked-stale").length,pending:rows.filter(x=>x.s.pendingRevision).length};
}
function airChapterSyncLevel(chapter){
  const sections=chapter&&Array.isArray(chapter.sections)?chapter.sections:[];
  if(sections.some(s=>s&&!s.pendingRevision&&(window.ReportOutputPolicy?.needsContentReview(s)||s.syncStatus==="locked-stale"||s.syncStatus==="stale")))return "missing";
  if(sections.some(s=>s&&s.pendingRevision))return "pending";
  return "ok";
}
function airChapterSyncTitle(level){return level==="ok"?"本章逻辑已同步":level==="missing"?"本章仍有受影响小节待生成或待处理":"本章候选稿待确认";}
function airDocLogicBarHtml(){
  const state=airReportLogicImpactSummary(),pending=chapters.filter(c=>c.checked!==false).flatMap(c=>c.sections||[]).filter(s=>s.pendingRevision),inputPlanId=pending.some(s=>s.pendingRevision.completionInputPlanId)&&typeof reportCandidateInputIdentity==='function'?reportCandidateInputIdentity():null;
  const origin=s=>window.ProjectWorkflow?.candidateOrigin?.(s.pendingRevision,{inputPlanId,outputPolicyVersion:window.ReportOutputPolicy?.contentVersion})?.status||'legacy';
  const legacy=pending.filter(s=>origin(s)!=='current').length,candidates=pending.filter(s=>!s.locked&&origin(s)==='current').length;
  const summary=(state.total?'已标记 '+state.total+' 个受影响小节':'录入经理意见后，只标记真正受影响的小节')+(pending.length?'；已保存候选 '+pending.length+' 个'+(legacy?'（其中 '+legacy+' 个历史/旧计划候选，非当前新版）':'，生成计划与当前一致，仍须核对'):'')+(state.locked?'；'+state.locked+' 个已锁定':'');
  const progress=aiReportImpactedProgress&&aiReportImpactedProgress.active?'<strong class="air-impacted-progress">生成进度 '+aiReportImpactedProgress.done+'/'+aiReportImpactedProgress.total+'</strong>':'';
  const generateLabel=progress?'生成中 '+aiReportImpactedProgress.done+'/'+aiReportImpactedProgress.total:'生成候选稿';
  const acceptStatus=airAcceptCandidatesProgress&&airAcceptCandidatesProgressVisible()?'<span class="air-accept-progress" role="status" aria-live="polite">'+escapeHtml(airAcceptCandidatesProgress)+'</span>':'';
  return '<div class="air-doc-logicbar"><b>报告逻辑与同步</b><button type="button" class="air-doc-tool air-doc-delivery">验收与运行保障</button><span>'+summary+'</span>'+progress+acceptStatus+'<button type="button" class="air-doc-tool air-doc-report-logic" '+(airAcceptCandidatesBusy?'disabled':'')+'>调整全报告逻辑</button><button type="button" class="air-doc-tool air-doc-keep-original" '+(state.unlocked&&!progress&&!airAcceptCandidatesBusy?'':'disabled')+'>批量保持原文</button><button type="button" class="air-doc-tool primary air-doc-update-impacted" '+(!progress&&!aiReportBusy&&!airAcceptCandidatesBusy?'':'disabled')+'>'+generateLabel+'</button>'+(candidates?'<button type="button" class="air-doc-tool primary air-doc-accept-candidates" '+(airAcceptCandidatesBusy||progress||aiReportBusy?'disabled':'')+'>'+(airAcceptCandidatesBusy?'正在处理，请稍候':'批量接受候选稿（'+candidates+'）')+'</button>':'')+(typeof airCandidateProblemListHtml==='function'?airCandidateProblemListHtml():'')+(typeof airLengthDeliveryHtml==='function'?airLengthDeliveryHtml():'')+'</div>';
}
function airOpenCandidateScope(){
  if(aiReportBusy||aiReportImpactedProgress?.active||airAcceptCandidatesBusy)return;
  document.getElementById('airCandidateScope')?.remove();
  const hasPending=chapters.some(c=>c.checked!==false&&(c.sections||[]).some(s=>s.pendingRevision));
  document.body.insertAdjacentHTML('beforeend','<div class="air-modal-overlay" id="airCandidateScope"><div class="air-modal-card air-report-logic-modal" role="dialog" aria-modal="true" aria-labelledby="airCandidateScopeTitle"><div class="air-modal-head"><b id="airCandidateScopeTitle">生成候选稿</b><button type="button" data-scope-close aria-label="关闭">×</button></div><p>请选择生成范围。打开此窗口不会调用AI；候选稿接受后才替换正文。</p><label style="display:block;padding:12px"><input type="radio" name="airCandidateScope" value="affected" checked> 仅受影响小节（默认）</label><label style="display:block;padding:12px"><input type="radio" name="airCandidateScope" value="all"> 全部小节</label>'+(hasPending?'<label style="display:block;padding:12px"><input type="checkbox" data-scope-replace> 重新生成并保留旧候选历史</label><p>勾选后按当前篇幅计划、财务数据与规则生成，不沿用旧候选的短版契约；旧候选完整留存，不会自动接受。调用AI前须确认项目库保存成功。</p>':'')+'<p>全部小节调用量较大；锁定小节须先人工解除锁定。未勾选保留历史重新生成时，不替换已有候选。</p><div class="air-modal-actions"><button type="button" class="btn ghost" data-scope-close>取消</button><button type="button" class="btn" data-scope-start>继续</button></div></div></div>');
  const modal=document.getElementById('airCandidateScope');
  const summary=airReportLogicImpactSummary(),notice=document.createElement('p');
  notice.setAttribute('role','status');
  notice.textContent=summary.unlocked?'当前可生成 '+summary.unlocked+' 个受影响小节（含尚未按最新精简、依据清单规则确认的旧正文）。待补标红直接应用于预览和导出，不单独触发AI生成。':summary.pending?'受影响小节已有 '+summary.pending+' 个待审候选。若需按当前计划重做，请勾选“重新生成并保留旧候选历史”；锁定小节仍须人工解除锁定。':'当前没有已标记的受影响小节。修改某一节，请取消后点击该节的“调整本节生成逻辑”或“AI修改”；需要按最新通用规则重做整篇，请选择“全部小节”。';
  modal.querySelector('.air-modal-actions').before(notice);
  const start=modal.querySelector('[data-scope-start]');
  const updateScope=()=>{start.disabled=modal.querySelector('input[name="airCandidateScope"]:checked')?.value!=='all'&&!summary.unlocked&&!(modal.querySelector('[data-scope-replace]')?.checked&&summary.pending>0);};
  modal.querySelectorAll('input[name="airCandidateScope"]').forEach(input=>input.onchange=updateScope);
  if(hasPending)modal.querySelector('[data-scope-replace]').onchange=updateScope;
  updateScope();
  modal.querySelectorAll('[data-scope-close]').forEach(button=>button.onclick=()=>modal.remove());
  modal.querySelector('[data-scope-start]').onclick=()=>{const all=modal.querySelector('input[name="airCandidateScope"]:checked')?.value==='all',replaceExisting=!!modal.querySelector('[data-scope-replace]')?.checked;modal.remove();void airGenerateImpactedCandidates(all,replaceExisting);};
  modal.querySelector('input:checked').focus();
}
function airOpenKeepOriginal(){
  if(aiReportImpactedProgress?.active||airAcceptCandidatesBusy)return;
  let scope;try{scope=airCaptureReportMutation();}catch(error){return alert(error.message);}
  const rows=chapters.filter(c=>c.checked!==false).flatMap(c=>c.sections.map((s,si)=>({c,s,si}))).filter(({s})=>s.syncStatus==="stale"&&s.staleKind==="logic"&&!s.locked&&!s.pendingRevision&&(s.content||s.editedHtml)&&!(s.staleKeys||[]).some(key=>key!=="report_logic"));
  if(!rows.length)return alert("没有可保持原文的小节：空白、锁定、已有候选稿或同时有数据变化的小节不在本次范围。");
  document.getElementById("airKeepOriginalModal")?.remove();
  document.body.insertAdjacentHTML("beforeend",'<div class="air-modal-overlay" id="airKeepOriginalModal"><div class="air-modal-card air-report-logic-modal"><div class="air-modal-head"><b>批量保持原文</b><button class="air-modal-close">×</button></div><p>仅确认勾选小节的现有正文无需按本轮逻辑重写；不改正文，不接受或删除候选稿。以后逻辑再次变化仍会提醒。</p><label><input type="checkbox" id="airKeepAll"> 全选 / 取消全选</label><div class="air-report-logic-list">'+rows.map((x,i)=>'<label style="display:block;padding:10px"><input type="checkbox" data-keep-index="'+i+'"> '+escapeHtml(x.c.name+'｜'+x.s.t)+'</label>').join('')+'</div><div role="status" id="airKeepStatus"></div><div class="air-modal-actions"><button class="btn ghost air-modal-close">取消</button><button class="btn" id="airKeepSave">确认所选保持原文</button></div></div></div>');
  const modal=document.getElementById("airKeepOriginalModal"),boxes=[...modal.querySelectorAll('[data-keep-index]')],button=modal.querySelector('#airKeepSave'),status=modal.querySelector('#airKeepStatus');
  modal.querySelectorAll('.air-modal-close').forEach(b=>b.onclick=()=>{if(!airAcceptCandidatesBusy)modal.remove();});
  modal.querySelector('#airKeepAll').onchange=e=>boxes.forEach(b=>b.checked=e.target.checked);
  button.onclick=async()=>{
    if(airAcceptCandidatesBusy)return;
    const selected=boxes.filter(b=>b.checked).map(b=>rows[Number(b.dataset.keepIndex)]);
    if(!selected.length){status.textContent="请先勾选需要保持原文的小节。";return;}
    airAcceptCandidatesBusy=true;button.disabled=true;
    try{
      await airGuardReportMutation(scope);
      if(selected.some(x=>!chapters.includes(x.c)||!x.c.sections.includes(x.s)))throw new Error('小节已变化，请关闭后重新选择');
      const count=selected.filter(x=>ProjectWorkflow.keepOriginalLogic(x.s)).length;
      if(count)ProjectWorkflow.createReportVersion(projectWorkflow,chapters,currentReportVersionMeta("人工复核："+count+" 节保持原文"));
      const saved=await persistReportDraft();airCheckReportMutation(scope);airSaveState();airBuildDocPane();
      if(!saved.ok){status.textContent="保存失败，请勿刷新。确认记录仍在当前页面，点击确认可重试保存。";return;}
      modal.remove();alert("已保存保持原文的复核记录。"+(saved.remote?"项目库已确认保存。":"仅本机已保存，项目库尚未同步。"));
    }catch(error){status.textContent="保存失败，请勿刷新："+error.message;}
    finally{airAcceptCandidatesBusy=false;button.disabled=false;}
  };
}
function airJsonObject(text){
  const raw=String(text||"").replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,""),start=raw.indexOf("{"),end=raw.lastIndexOf("}");
  if(start<0||end<start)throw new Error("AI没有返回可识别的影响清单");
  return JSON.parse(raw.slice(start,end+1));
}
async function airOpenWholeReportLogicEditor(){
  const type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent";
  if(window.ReportLogicCore){try{await ReportLogicCore.load(type);}catch(error){alert("生成逻辑加载失败："+error.message);return;}}
  const items=chapters.filter(c=>c.checked).flatMap(c=>c.sections.map((s,si)=>{const info={chapter:c,section:s,si},base=airEnsureEditableLogicSnapshot(info,reportSectionLogicSnapshot(c,s));return {c,s,si,base,rule:base.rules[0]};}));
  if(!items.length)return alert("当前报告还没有可调整的小节。");
  document.getElementById("airReportLogicModal")?.remove();
  const rows=items.map(x=>'<div class="air-report-logic-row" data-cn="'+x.c.cn+'" data-si="'+x.si+'"><label class="air-report-logic-pick"><input type="checkbox" class="air-report-logic-check"><b>'+escapeHtml(x.c.cn+'·'+x.c.name+'｜'+x.s.t)+'</b><span>'+(x.s.locked?'已锁定，仅标记提醒':(x.s.content||x.s.editedHtml?'有正文，可生成候选稿':'暂无正文，保存逻辑后首次生成生效'))+'</span></label><label>本节生成方法<textarea class="air-report-logic-writing" rows="3">'+escapeHtml(x.rule.writingLogic||"")+'</textarea></label><label>输出形式（可写“文字”“表格：列名…”或二者组合）<input class="air-report-logic-output" value="'+escapeHtml(x.rule.outputForm||"文字")+'"></label><div class="air-report-logic-reason"></div></div>').join("");
  document.body.insertAdjacentHTML("beforeend",'<div class="air-modal-overlay" id="airReportLogicModal"><div class="air-modal-card air-report-logic-modal"><div class="air-modal-head"><div><b>调整全报告逻辑与影响范围</b><span>把经理对结构、论证框架或表格填法的意见一次写清。AI只判断受影响小节；保存后仍不覆盖正文。</span></div><button type="button" class="air-modal-close">×</button></div><div class="air-report-logic-intro"><label>经理本轮整体意见<textarea id="airReportLogicInstruction" rows="5" placeholder="例如：市场分析改为‘需求—供给—价格—竞品—结论’；财务评价增加敏感性表，列为变动因素、变动幅度、IRR、NPV和判断；其他章节不要改。"></textarea></label><div id="airReportLogicStatus">先点“智能判断影响范围”，再检查勾选项和每节逻辑。</div></div><div class="air-report-logic-list">'+rows+'</div><div class="air-enhance-guard">安全边界：智能判断只勾选候选范围；你可增减勾选并修改逻辑。锁定小节不自动生成，所有新正文均先进入“候选稿”，人工接受后才替换。</div><div class="air-modal-actions"><button type="button" class="btn ghost air-modal-close">取消</button><button type="button" class="btn ghost" id="airReportLogicAnalyze">智能判断影响范围</button><button type="button" class="btn" id="airReportLogicSave">保存逻辑并标记影响</button><button type="button" class="btn" id="airReportLogicGenerate">保存并生成候选稿</button></div></div></div>');
  const modal=document.getElementById("airReportLogicModal"),close=()=>modal?.remove();
  modal.querySelectorAll(".air-modal-close").forEach(button=>button.onclick=close);
  modal.querySelectorAll(".air-report-logic-check").forEach(box=>box.onchange=()=>box.closest(".air-report-logic-row").classList.toggle("selected",box.checked));
  modal.querySelector("#airReportLogicAnalyze").onclick=airAnalyzeWholeReportLogicImpact;
  modal.querySelector("#airReportLogicSave").onclick=()=>airSaveWholeReportLogic(false);
  modal.querySelector("#airReportLogicGenerate").onclick=()=>airSaveWholeReportLogic(true);
  modal.querySelector("#airReportLogicInstruction").focus();
}
async function airAnalyzeWholeReportLogicImpact(){
  const modal=document.getElementById("airReportLogicModal"),input=modal?.querySelector("#airReportLogicInstruction"),status=modal?.querySelector("#airReportLogicStatus"),button=modal?.querySelector("#airReportLogicAnalyze");if(!modal||!input)return;
  const instruction=input.value.trim();if(!instruction){input.focus();status.textContent="请先填写经理的整体意见。";return;}
  const catalog=chapters.filter(c=>c.checked).flatMap(c=>c.sections.map((s,si)=>({cn:String(c.cn),si,chapter:c.name,title:s.t,currentLogic:reportLogicText(c,s,false),hasContent:!!(s.content||s.editedHtml),locked:!!s.locked})));
  button.disabled=true;button.textContent="正在判断…";status.textContent="AI正在做一次性影响分析，不联网、不改正文。";
  try{
    const answer=await callGen("你是可研报告变更影响分析器。只输出JSON对象：{affected:[{cn,si,reason,writingLogic,outputForm}]}。只选择确实受意见影响的小节，禁止为了省事全选；保留事实和数字口径，不补造数据。结构增删意见映射到最接近的现有小节。writingLogic写该节调整后的完整生成方法，outputForm写明确输出形式和表格列名。", "经理意见：\n"+instruction+"\n\n当前报告小节目录与逻辑：\n"+JSON.stringify(catalog));
    const result=airJsonObject(answer),affected=Array.isArray(result.affected)?result.affected:[];let count=0;
    modal.querySelectorAll(".air-report-logic-row").forEach(row=>{const hit=affected.find(x=>String(x.cn)===String(row.dataset.cn)&&Number(x.si)===Number(row.dataset.si)),box=row.querySelector(".air-report-logic-check");box.checked=!!hit;row.classList.toggle("selected",!!hit);row.dataset.reason=hit?.reason||"";row.querySelector(".air-report-logic-reason").textContent=hit?.reason?("影响原因："+hit.reason):"";if(hit?.writingLogic)row.querySelector(".air-report-logic-writing").value=hit.writingLogic;if(hit?.outputForm)row.querySelector(".air-report-logic-output").value=hit.outputForm;if(hit)count++;});
    status.textContent="已判断出 "+count+" 个受影响小节。请检查勾选和逻辑，必要时手工增减后再保存。";
  }catch(error){status.textContent="影响判断失败："+error.message+"。你仍可手工勾选并填写。";}finally{button.disabled=false;button.textContent="重新判断影响范围";}
}
async function airSaveWholeReportLogic(generateCandidates){
  try{await airGuardReportMutation(airCaptureReportMutation());}catch(error){return alert(error.message);}
  const modal=document.getElementById("airReportLogicModal"),instruction=modal?.querySelector("#airReportLogicInstruction")?.value.trim()||"报告整体生成逻辑调整",selected=[...(modal?.querySelectorAll(".air-report-logic-row")||[])].filter(row=>row.querySelector(".air-report-logic-check")?.checked);if(!selected.length)return alert("请至少勾选一个受影响小节。");
  const changes=selected.map(row=>{const info=airFindChapterSection(row.dataset.cn,+row.dataset.si);if(!info)return null;const base=airEnsureEditableLogicSnapshot({chapter:info.chapter,section:info.section,si:+row.dataset.si},reportSectionLogicSnapshot(info.chapter,info.section)),rules=base.rules.map((rule,index)=>index?rule:Object.assign({},rule,{writingLogic:row.querySelector(".air-report-logic-writing").value.trim()||rule.writingLogic,outputForm:row.querySelector(".air-report-logic-output").value.trim()||"文字",changeReason:instruction}));return {cn:row.dataset.cn,si:+row.dataset.si,reason:row.dataset.reason||instruction,force:true,logicSnapshot:Object.assign({},base,{rules,localOverride:true,updatedAt:new Date().toISOString(),changeReason:instruction})};}).filter(Boolean);
  const hits=ProjectWorkflow.markLogicImpacted(chapters,changes,instruction);projectWorkflow.reportLogicPlan={instruction,createdAt:new Date().toISOString(),impacts:hits.map(x=>({cn:x.cn,si:x.si,title:x.title,locked:x.locked,reason:x.reason}))};saveDraft();airSaveState();modal.remove();airBuildDocPane();
  if(generateCandidates)return airGenerateImpactedCandidates();
  alert("已保存并标记 "+hits.length+" 个受影响小节。正文未改变，可在右侧点击“生成受影响候选稿”。");
}
async function airGenerateImpactedCandidates(regenerateAll=false,replaceExisting=false,lengthSectionKeys=null){
  if(aiReportBusy||aiReportImpactedProgress?.active||airAcceptCandidatesBusy)return;
  let context;try{context=airCaptureReportMutation();}catch(error){return alert(error.message);}
  const all=chapters.filter(c=>c.checked!==false).flatMap(c=>c.sections.map((s,si)=>({c,s,si})));
  const lengthScope=Array.isArray(lengthSectionKeys)?new Set(lengthSectionKeys):null;
  // An explicit click targets thin analysis only. Existing candidates and locks
  // remain protected; neither opening the panel nor a short result triggers AI.
  const lengthRows=lengthScope?all.filter(x=>lengthScope.has(x.c.name+' / '+x.s.t)&&!x.s.locked&&x.s.syncStatus!=='locked-stale'&&!x.s.pendingRevision):null;
  if(regenerateAll&&all.some(x=>x.s.locked||(!replaceExisting&&x.s.pendingRevision)))return alert("全篇重新生成前，请先解除需要重写小节的锁定；已有候选请勾选“重新生成并保留旧候选历史”，不会删除旧稿。");
  const tasks=(lengthRows||(regenerateAll?all:airCandidateImpactRows().filter(x=>!x.s.locked&&x.s.syncStatus!=="locked-stale"&&(replaceExisting||!x.s.pendingRevision)))).map(t=>({...t,context:airCaptureReportMutation({chapter:t.c,section:t.s})}));
  const replacing=tasks.filter(x=>x.s.pendingRevision).length;
  const locked=airReportLogicImpactSummary().locked;if(!tasks.length)return alert(lengthScope?'篇幅不足的小节已锁定或已有候选，请先处理；未调用AI，旧稿保留。':locked?"没有可自动生成的小节；受影响小节均已锁定，需要人工解除锁定。":"没有待同步的小节。");
  if(!confirm("将为 "+tasks.length+(lengthScope?" 个篇幅不足小节补充分析并生成候选稿":regenerateAll?" 个小节按最新通用规则全篇重新生成候选稿":" 个受影响小节生成候选稿")+"，会调用AI，不会覆盖现有正文。"+(lengthScope?'只补有依据的分析，保留原有标题、表格和有效内容；资料不足不凑字，不自动再次返修。':'')+(replacing?'其中 '+replacing+' 个旧候选将完整留存历史，生成失败仍保留旧候选。':'')+"是否继续？"))return;
  const batch={active:true,done:0,total:tasks.length,failed:0,failures:[]};
  aiReportImpactedProgress=batch;
  try{
    if(replaceExisting&&typeof reportConfirmGenerationLength==='function'&&!await reportConfirmGenerationLength()){batch.active=false;return;}
    await airGuardReportMutation(context);
    if(replacing){
      const saved=await persistReportDraft();
      await airGuardReportMutation(context);
      if(!saved.ok||!saved.remote)throw Error('旧候选尚未确认同步到项目库，请先核对保存冲突；本次未调用AI，旧稿未改变');
    }else if(window.ResearchUI?.active())await ResearchUI.flush();
  }catch(error){batch.active=false;return alert('尚未开始调用AI：'+error.message);}
  if(aiReportImpactedProgress!==batch)return;
  try{await airGuardReportMutation(context);}catch(error){batch.active=false;return alert('尚未开始调用AI：'+error.message);}
  airBuildDocPane();
  const updateProgress=()=>{const progress=document.querySelector(".air-impacted-progress"),button=document.querySelector(".air-doc-update-impacted");if(progress)progress.textContent="生成进度 "+aiReportImpactedProgress.done+"/"+aiReportImpactedProgress.total;if(button){button.disabled=true;button.textContent="生成中 "+aiReportImpactedProgress.done+"/"+aiReportImpactedProgress.total;}};
  updateProgress();
  await runWorkerPool(tasks.slice(),async t=>{if(aiReportImpactedProgress!==batch)return;try{
    airCheckReportMutation(context);const info={chapter:t.c,section:t.s},taskContext=t.context;await airGuardReportMutation(taskContext);
    if(t.c.checked===false)throw Error('本节已移出生成范围，本次未调用AI');
    if(t.s.locked||(!replaceExisting&&t.s.pendingRevision))throw Error('小节已有候选或已锁定');
    const policyReview=!!lengthScope||replaceExisting||regenerateAll||window.ReportOutputPolicy?.needsContentReview(t.s);
    const instruction=(lengthScope?'本节篇幅低于用户确认的分配，请按已确认目标补充有依据的比较、原因、条件、风险及实施分析；现有有效内容和业务子标题完整保留，不改成摘要，不重复堆字，缺资料明确待补。':'')+(policyReview?'按用户确认的章节篇幅计划和最新通用成稿要求更新本节，保留业务分类标题、普通列表、必要表格及事实—比较—因果—判断的分析深度；仅删除套话和重复铺陈，不把有效分析压成摘要。依据章节只列文件清单，保留完整适用依据及已核实出处；保留已核实事实与测算口径，不得编造。'+(t.s.staleReason||''):'报告生成逻辑已调整：'+(t.s.staleReason||'按最新项目级逻辑更新')+'。只修改受影响内容，保留标题分类、列表、分析深度和真实事实数字，缺失数据标待补。');
    const generationOptions={...(taskContext.pending?{candidateRegeneration:taskContext.pendingToken}:{}),...(regenerateAll?{autoRepair:true}:{})};
    const hasDraft=!!(t.s.content||t.s.editedHtml),text=hasDraft?await reviseSection(t.c,t.s,instruction,undefined,generationOptions):await generateSection(t.c,t.s,undefined,generationOptions);
    if(aiReportImpactedProgress!==batch)return;
    await airGuardReportMutation(taskContext);
    if(!reportHasVisibleBody({content:text}))throw Error('未返回有效正文');
    const generatedInput=ProjectWorkflow.generatedInputPlanId(t.s,text);
    if(replaceExisting&&(!generatedInput||!ProjectWorkflow.generatedContract(t.s,text)))throw Error('新结果缺少本次生成计划凭据，未替换旧候选；请重试当前计划生成');
    if(generatedInput&&typeof reportCandidateInputIdentity==='function'&&generatedInput!==reportCandidateInputIdentity())throw Error('生成期间篇幅、资料或财务输入已变化，旧候选保留，请按当前计划重试');
    const meta={logicRevision:t.s.logicSnapshot||reportLogicRevision(t.c,t.s,instruction),allowLogicAdoption:!!t.s.logicSnapshot?.localOverride,...(policyReview?{outputPolicyVersion:window.ReportOutputPolicy?.contentVersion}:{})};
    if(taskContext.pending){
      if(!ProjectWorkflow.replaceCandidate(t.s,text,'按当前计划重新生成（旧候选已保留）',meta,taskContext.pendingToken))throw Error('旧候选已变化或锁定，新结果未覆盖');
    }else airStoreNewCandidate(info,text,regenerateAll?'全篇重新生成':hasDraft?'同步最新报告逻辑':'按最新框架新增小节',meta);
    delete t.s.candidateGenerationFailure;
    saveDraft();airSaveState();airRefreshSection(t.c.cn,t.si);
  }catch(error){
    const failure={sectionKey:t.c.name+' / '+t.s.t,code:error.code||'section-generation-failed',message:String(error.message||'本节生成失败')};batch.failed++;batch.failures.push(failure);
    // A failed attempt stays visible after reopening; never write into a changed round/candidate.
    try{airCheckReportMutation(t.context);t.s.candidateGenerationFailure={...failure,createdAt:new Date().toISOString()};saveDraft();}catch(_){}
  }finally{batch.done++;if(aiReportImpactedProgress===batch)updateProgress();}},3);
  if(aiReportImpactedProgress!==batch)return;
  const failed=aiReportImpactedProgress.failed;aiReportImpactedProgress.active=false;
  try{airCheckReportMutation(context);}catch(error){return alert(error.message+'；未采用的结果不计为成功。');}
  let saveWarning='';
  let batchReview=null;
  if(typeof airCandidateBatchSummary==='function'){
    try{
      const reviewPlan=window.ReportCompletionContract&&typeof reportCompletionPlan==='function'?reportCompletionPlan():null;
      tasks.forEach(t=>{if(t.s.pendingRevision&&typeof reportReviewCandidate==='function')reportReviewCandidate(t.c,t.s,reviewPlan);});
      batchReview=airCandidateBatchSummary(tasks);
    }catch(error){saveWarning='\n候选检查尚未完成：'+error.message+'。这批不能认定为已通过，请保留原稿并核对。';}
  }
  if(replacing){try{const saved=await persistReportDraft();airCheckReportMutation(context);if(!saved.ok||!saved.remote)saveWarning+='\n新旧候选仍保留在当前页面，但项目库尚未确认同步，请勿刷新，先重试保存。';}catch(error){saveWarning+='\n保存未完成：'+error.message+'。新旧候选保留在当前页面，请勿刷新。';}}else saveDraft();
  try{airCheckReportMutation(context);}catch(error){return alert(error.message+'；未写入当前项目。');}
  const reviewText=batchReview?'\n本轮检查：'+batchReview.eligible+' 个候选可接受（事实仍须核对），'+batchReview.blocked+' 个未通过，'+batchReview.locked+' 个已锁定。'+(batchReview.problems.length?'问题已列在上方“候选问题清单”，可逐节定位；没有被自动忽略。':''):'';
  airSaveState();airBuildDocPane();alert("已生成 "+(tasks.length-failed)+"/"+tasks.length+" 个候选稿"+(failed?"，"+failed+" 个失败可单独重试":"")+"。请逐节接受或拒绝，现有正文尚未被覆盖。"+reviewText+saveWarning+(failed?'\n'+batch.failures.map(row=>row.sectionKey+'：'+row.message).join('\n'):''));
}
function airSectionMaterialState(chapter,section){
  if(!window.ReportLogicCore)return {rules:[],missing:[],ready:false};
  const type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",ctx=airMaterialContext(),rules=ReportLogicCore.match(type,chapter.name,section.t,{projectText:[project.name,project.type,project.location,project.desc].filter(Boolean).join(" "),businessScenario:ctx.businessScenario});
  const statuses=rules.map(rule=>ReportLogicCore.generationReadiness?ReportLogicCore.generationReadiness(rule,ctx):ReportLogicCore.requirementStatus(rule,ctx)),missing=[...new Set(statuses.flatMap(x=>x.missing||[]))];
  const criticalRules=rules.filter((rule,index)=>statuses[index]&&statuses[index].level==="critical"),frameworkRules=rules.filter((rule,index)=>statuses[index]&&statuses[index].level==="framework");
  return {rules,statuses,missing,criticalRules,frameworkRules,ready:!!rules.length&&!missing.length,level:criticalRules.length?"critical":frameworkRules.length?"framework":"ready"};
}
function airRequirementChinese(value,kind){
  const maps={
    time:{effective_at_generation:"以报告生成日为准",latest_12_months:"最近12个月",latest_3_years:"最近3年",current_model_version:"当前测算模型版本",project_current:"本项目当前有效资料"},
    geo:{city:"所在城市",district:"所在行政区",street:"所在街道",radius:"项目周边范围",project:"本项目",multi_level:"国家与地方多层级",national:"全国",applicable_area:"政策适用区域"}
  };
  return maps[kind]?.[value]||(kind==="time"?"按本节所需统计时点":"按本项目适用范围");
}
function airRequirementSummary(requirement){
  const fields=(requirement.fields||[]).slice(0,4).map(field=>field.label).join("、")||"本节必要字段";
  const time=airRequirementChinese(requirement.timeScope?.kind,"time"),geo=airRequirementChinese(requirement.geoScope?.level,"geo");
  const quality=requirement.quality||{},budget=requirement.budget||{},version=Number(requirement.refinementVersion||0);
  return requirement.title+"〔字段："+fields+"；时点："+time+"；范围："+geo+"；质量：不低于"+(quality.minScore||80)+"分"+(quality.crossCheck?"、需交叉核验":"")+"；检索上限："+(budget.maxQueries||1)+"次/"+(budget.maxResults||5)+"条；"+(version?"已人工细化至第"+version+"版":"系统初始判断")+"〕";
}
function airSectionMaterialHtml(chapter,section,si){
  const st=airSectionMaterialState(chapter,section),type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",ctx=airMaterialContext(),plan=window.ReportLogicCore?.sourcePlan?ReportLogicCore.sourcePlan(type,chapter.name,section.t,{projectText:[project.name,project.type,project.location,project.desc].filter(Boolean).join(" "),location:project.location||"",businessScenario:ctx.businessScenario,context:ctx}):{needs:[],requirements:[]};
  const enhance=aiReportCanEnhanceLogic&&st.rules.length?'<button type="button" class="air-logic-enhance air-section-enhance" data-cn="'+chapter.cn+'" data-si="'+si+'">🛠 从本节成稿提炼增强规则</button>':'';
  const needs=plan.needs||[],needed=needs.filter(x=>!x.ready),requirements=plan.requirements||[],planText=(needed.length?needed:needs).map(x=>x.label+"："+x.task).join("；"),exactText=requirements.slice(0,3).map(airRequirementSummary).join("；");
  const css=st.ready?"ok":st.level==="critical"?"missing":"pending",title=st.ready?"本节依据已找到，智能数据需求仍可继续细化":st.level==="critical"?"框架将先生成，以下关键依据待补":"可先生成通用框架，项目事实后续核实";
  const ids=escapeHtml(st.rules.map(r=>r.id).join(",")),required=escapeHtml(planText);
  const upload='<button type="button" class="air-material-upload" data-rule-id="'+ids+'" data-chapter="'+escapeHtml(chapter.name)+'" data-section="'+escapeHtml(section.t)+'" data-cn="'+chapter.cn+'" data-si="'+si+'">＋ 上传材料并补强本节</button>';
  const webRequirement=requirements.find(x=>x.webAllowed),schema=webRequirement?encodeURIComponent(JSON.stringify(webRequirement)):"",web=st.missing.includes("web_search")&&webRequirement?'<button type="button" class="air-web-search" data-rule-id="'+ids+'" data-chapter="'+escapeHtml(chapter.name)+'" data-section="'+escapeHtml(section.t)+'" data-query="'+escapeHtml(webRequirement.query)+'" data-requirement-schema="'+schema+'" data-required-sources="'+required+'">🌐 精确联网（最多1次/5条）</button>':'';
  const standard=window.GaibaoSectionDataStandard;
  const fixed=window.GaibaoSectionDataUI?.applicable() && standard?.findSection(chapter.name,section.t);
  const editableRequirement=requirements[0],editSchema=editableRequirement?encodeURIComponent(JSON.stringify(editableRequirement)):"",refine=editableRequirement?'<button type="button" class="air-logic-enhance air-refine-requirement" data-requirement-schema="'+editSchema+'">🎯 '+(fixed?'调整本次检索条件':'调整本节数据需求')+'</button>':'';
  if(fixed){
    const open='<button type="button" class="air-logic-enhance" data-section-data-id="'+escapeHtml(fixed.id)+'">逐节数据核对 · 本节</button>';
    const current=window.GaibaoSectionDataUI.context(),rows=window.GaibaoSectionDataSources.sectionPlan(fixed,current,standard,project.location||''),ready=rows.filter(r=>r.ready).length;
    const search=rows.filter(r=>r.dataRequirement.webAllowed&&!r.ready).map(r=>'<button type="button" class="air-web-search" data-rule-id="'+escapeHtml(r.ruleId)+'" data-chapter="'+escapeHtml(chapter.name)+'" data-section="'+escapeHtml(section.t)+'" data-query="'+escapeHtml(r.dataRequirement.query)+'" data-requirement-schema="'+encodeURIComponent(JSON.stringify(r.dataRequirement))+'">搜索'+escapeHtml(r.title)+'</button>').join('');
    return '<div class="air-section-material pending"><b>非居改保固定取数标准 · '+escapeHtml(standard.version)+'</b><span><strong>本节核心需求：</strong>'+escapeHtml(fixed.question)+'</span><span><strong>取数顺序：</strong>'+escapeHtml(fixed.sources.map(key=>standard.sourceLabels[key]).join(' → '))+'</span>'
      +'<span>'+(current?'✅ 已核实或不适用 '+ready+' / '+rows.length+' 项；其余见清单逐项核对。':'尚未读取本轮字段；打开清单即可核对，未读取不能算缺失。')+'</span>'
      +(search?'<details><summary>本节可网上补充的字段</summary>'+search+'</details>':'')+'<div class="air-section-material-actions">'+open+upload+enhance+'</div></div>';
  }
  const stop='系统按“已有资料 → 知识库 → 数据接口/测算 → 必要时精确联网 → 人工材料”寻源；字段和质量门槛满足即停止，不会无边界搜索。';
  return '<div class="air-section-material '+css+'"><b>↳ '+title+'</b><span><strong>智能判断的数据需求：</strong>'+escapeHtml(exactText||"根据论证任务识别字段、时点、地域、来源和质量门槛")+'</span><span><strong>当前寻源任务：</strong>'+escapeHtml(planText||"优先使用已有项目材料、知识库、数据接口和测算结果")+'</span><span>'+stop+'</span><div class="air-section-material-actions">'+web+refine+upload+enhance+'</div></div>';
}
function airChapterMaterialLevel(chapter){const levels=chapter.sections.map(s=>airSectionMaterialState(chapter,s).level);return levels.includes("critical")?"missing":levels.includes("framework")?"pending":"ok";}
var airDocSectionObserver=null;
function airDeferredPreviewHtml(section,chapter,si){
  return '<h4>'+escapeHtml((chapters.indexOf(chapter)+1)+'.'+(si+1)+' '+section.t)+'</h4><div class="air-section-empty-state">滚动到此处时显示正文；原稿和候选稿均保留。</div>';
}
function airDehydratePreviewSection(el){
  if(!el||el.dataset.airHydrated!=='1'||!el.isConnected)return;
  if(el.contains&&document.activeElement&&el.contains(document.activeElement))return;
  const info=airFindChapterSection(el.dataset.airCn,Number(el.dataset.airSi));if(!info)return;
  el.dataset.airDeferred='1';delete el.dataset.airHydrated;el.style.minHeight='240px';
  el.innerHTML=airDeferredPreviewHtml(info.section,info.chapter,Number(el.dataset.airSi));
}
function airHydratePreviewSection(el){
  if(!el||el.dataset.airDeferred!=='1'||!el.isConnected)return;
  const info=airFindChapterSection(el.dataset.airCn,Number(el.dataset.airSi));
  if(!info)return;
  const {chapter,section}=info,si=Number(el.dataset.airSi);
  delete el.dataset.airDeferred;
  el.dataset.airHydrated='1';
  el.style.minHeight='';
  el.innerHTML='<h4>'+escapeHtml((chapters.indexOf(chapter)+1)+'.'+(si+1)+' '+section.t)+(section.numeric?' ⚠数据':'')+'</h4>'+airSectionMaterialHtml(chapter,section,si)+'<div class="body"></div>';
  airRenderCompletedSection(chapter,section,si);
}
function airObservePreviewSections(pane){
  airDocSectionObserver?.disconnect();airDocSectionObserver=null;
  const targets=pane.querySelectorAll('[data-air-deferred="1"]');
  if(!targets.length)return;
  if(typeof globalThis.IntersectionObserver!=='function'){targets.forEach(airHydratePreviewSection);return;}
  airDocSectionObserver=new IntersectionObserver(entries=>{
    if(document.getElementById('airDocPane')!==pane)return;
    entries.forEach(entry=>{if(entry.isIntersecting)airHydratePreviewSection(entry.target);else airDehydratePreviewSection(entry.target);});
  },{root:null,rootMargin:'600px 0px'});
  targets.forEach(el=>airDocSectionObserver.observe(el));
}
function airApplyDocMaterialStatuses(){
  chapters.filter(c=>c.checked).forEach(c=>{c.sections.forEach((s,si)=>{const el=document.querySelector('#sec_'+c.cn+'_'+si+' .air-section-material');if(el)el.outerHTML=airSectionMaterialHtml(c,s,si);});const dot=document.querySelector('.air-doc-outline .chip[data-cn="'+c.cn+'"] .air-material-dot');if(dot){const level=airChapterSyncLevel(c);dot.className="air-material-dot "+level;dot.title=airChapterSyncTitle(level);}});
}
function airBuildDocPane(){
  const pane = document.getElementById("airDocPane");
  if(!pane) return;
  pane.classList.remove("empty");
  const active = chapters.filter(c=>c.checked);
  const totalSec = active.reduce((n,c)=>n+c.sections.length,0);
  const deferPreview=totalSec>12&&typeof globalThis.IntersectionObserver==='function';
  const outline = active.map(c=>{const level=airChapterSyncLevel(c);return '<span class="chip" data-cn="'+c.cn+'"><i class="air-material-dot '+level+'" title="'+airChapterSyncTitle(level)+'"></i>'+c.cn+'·'+c.name+'</span>';}).join("");
  const body = active.map(c=>'<div class="chapter-block" id="block_'+c.cn+'"><h3><span class="cn">'+c.cn+'</span>'+c.name+'</h3>'
    + c.sections.map((s,si)=>{const ready=reportHasVisibleBody(s),hasCandidate=!!s.pendingRevision,title=escapeHtml((chapters.indexOf(c)+1)+'.'+(si+1)+' '+s.t);if(deferPreview)return '<div class="section-block" id="sec_'+c.cn+'_'+si+'" data-air-deferred="1" data-air-cn="'+escapeHtml(c.cn)+'" data-air-si="'+si+'" data-status="'+(ready?'done':hasCandidate?'candidate':s.generationFailure?'failed':'pending')+'" style="min-height:240px"><h4>'+title+'</h4><div class="air-section-empty-state">滚动到此处时显示正文；原稿和候选稿均保留。</div></div>';const content=ready?airSectionPreviewHtml(c,s,si):airEmptySectionBodyHtml(s,c,si);return '<div class="section-block '+(ready?'':'pending')+'" id="sec_'+c.cn+'_'+si+'" data-status="'+(ready?'done':hasCandidate?'candidate':s.generationFailure?'failed':'pending')+'"><h4>'+title+(s.numeric?' ⚠数据':'')+(ready?'<span class="done-stamp">已拟</span>'+airTrustBadgeHtml(s):hasCandidate?'<span class="air-candidate-stamp">候选待确认</span>':'')+'</h4>'+((ready||hasCandidate)?renderSectionLogicHtml(c,s,true):'')+airSectionMaterialHtml(c,s,si)+(ready?airSectionToolsHtml(c,s,si):'')+'<div class="body">'+content+'</div>'+airCandidateHtml(c,s,si)+'</div>';}).join("")
    +'</div>').join("");
  pane.innerHTML = '<div class="air-doc-head"><div class="air-doc-heading"><div class="air-doc-title">'+escapeHtml(project.name||"未命名项目")+'</div>'
    +'<div class="air-doc-meta">'+escapeHtml(project.industry||"")+' · 共 '+active.length+' 章 / '+totalSec+' 个子标题</div></div>'
    +'<div class="air-doc-actions">'+airReportVersionSelectHtml("current")+'<button type="button" class="air-doc-tool air-doc-chat-toggle">收起对话</button><button type="button" class="air-doc-tool air-doc-outline-toggle">收起章节</button><span class="air-doc-zoom"><button type="button" class="air-doc-tool air-doc-zoom-out" title="缩小">−</button><button type="button" class="air-doc-tool air-doc-zoom-reset" title="恢复100%"><span class="air-doc-zoom-value">100%</span></button><button type="button" class="air-doc-tool air-doc-zoom-in" title="放大">＋</button></span><button type="button" class="air-doc-tool air-doc-download">下载 Word</button><button type="button" class="air-doc-tool air-doc-fullscreen">全屏阅读</button><button type="button" class="air-doc-close" title="关闭报告预览">✕</button></div></div>'
    +airDocLogicBarHtml()+'<div class="air-doc-outline">'+outline+'</div>'
    +'<input type="file" id="airDocMaterialFile" accept=".txt,.md,.doc,.docx,.pdf,.xlsx,.xls,.csv" multiple hidden>'
    +'<div class="air-doc-scroll" id="airDocScroll">'+reportGlobalRequirementsHtml()+body+'</div>';
  aiReportHasDoc = true;
  airSetDocVisible(true);
  airApplyDocViewState();
  airObservePreviewSections(pane);
}
function airCompletedVersionForProgress(progress){
  if(!window.ProjectWorkflow?.latestCompleteReportVersion)return null;
  return ProjectWorkflow.latestCompleteReportVersion(projectWorkflow,progress&&progress.reportVersionId);
}
function airReportVersionSelectHtml(selectedId){
  const versions=Array.isArray(projectWorkflow&&projectWorkflow.reportVersions)?[...projectWorkflow.reportVersions].reverse():[];
  return '<label class="air-doc-version-picker">查看版本 <select class="air-doc-version-select"><option value="current" '+(selectedId==="current"?'selected':'')+'>当前工作稿</option>'+versions.map(version=>'<option value="'+escapeHtml(version.id)+'" '+(selectedId===version.id?'selected':'')+'>报告第'+Number(version.version||1)+'版 · '+escapeHtml(version.reason||"已保存版本")+'</option>').join("")+'</select></label>';
}
function airSavedVersionRules(chapter,section){
  const snapshotRules=section&&section.logicSnapshot&&Array.isArray(section.logicSnapshot.rules)?section.logicSnapshot.rules:[];
  let currentRules=[];
  if(window.ReportLogicCore){
    const type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",ctx=airMaterialContext();
    currentRules=ReportLogicCore.match(type,chapter.name,section.t,{projectText:[project.name,project.type,project.location,project.desc].filter(Boolean).join(" "),businessScenario:ctx.businessScenario})||[];
  }
  if(!snapshotRules.length)return {rules:currentRules,reconstructed:true};
  return {rules:snapshotRules.map(saved=>Object.assign({},currentRules.find(rule=>rule.id===saved.id)||{},saved)),reconstructed:false};
}
function airSavedVersionLogicHtml(chapter,section){
  const set=airSavedVersionRules(chapter,section),rules=set.rules;
  if(!rules.length)return '<div class="rpt-logic-note"><b>本节生成逻辑</b><div>该早期版本未保存逻辑快照，当前规则库也未匹配到对应规则。</div></div>';
  return '<div class="rpt-logic-note"><b>本节生成逻辑'+(set.reconstructed?'（按当前适用规则补显）':'（该版本快照）')+'</b><div>'+rules.map((rule,index)=>escapeHtml((rule.sourceNo?'第'+rule.sourceNo+'项：':'逻辑'+(index+1)+'：')+(rule.writingLogic||rule.title||"按本节规则生成")+(rule.outputForm?'；输出：'+rule.outputForm:''))).join("<br>")+'</div></div>';
}
function airSavedVersionFrameworkHtml(chapter,section){
  const set=airSavedVersionRules(chapter,section),rules=set.rules;
  if(!rules.length)return '<div class="air-section-material pending"><b>↳ 本版框架与数据需求（只读）</b><span>该早期版本没有保存对应框架，当前规则库也未匹配到该小节。</span></div>';
  return '<div class="air-section-material pending"><b>↳ 本版框架与数据需求（只读'+(set.reconstructed?'，按当前规则补显':'')+'）</b><span><strong>所需数据与材料：</strong>'+escapeHtml(rules.map(rule=>rule.requiredSources||"按本节论证需要取得项目事实、测算结果和适用依据").join("；"))+'</span><span><strong>输出框架：</strong>'+escapeHtml(rules.map(rule=>rule.outputForm||"文字").join("；"))+'</span><span><strong>缺失处理：</strong>'+escapeHtml(rules.map(rule=>rule.missingPolicy||"缺失内容标注待补，不得虚构").join("；"))+'</span></div>';
}
function airOpenCompletedVersion(progress){
  const version=airCompletedVersionForProgress(progress);
  if(!version){alert("没有找到可恢复的完整历史版本；当前工作稿仍保留，可继续生成缺失小节。");return;}
  airOpenReportVersionById(version.id);
}
function airOpenReportVersionById(versionId){
  const versions=Array.isArray(projectWorkflow&&projectWorkflow.reportVersions)?projectWorkflow.reportVersions:[],version=versions.find(item=>item&&item.id===versionId);
  if(!version){alert("没有找到这个报告版本，可能已被删除或尚未保存。");airRestoreDocPaneIfNeeded();return;}
  const pane=document.getElementById("airDocPane");if(!pane)return;
  const active=(version.chapters||[]).filter(c=>c.checked!==false),total=active.reduce((n,c)=>n+(c.sections||[]).length,0);
  const outline=active.map(c=>'<span class="chip" data-cn="saved_'+escapeHtml(c.cn)+'"><i class="air-material-dot ok"></i>'+escapeHtml(c.cn)+'·'+escapeHtml(c.name)+'</span>').join("");
  const body=active.map(c=>'<div class="chapter-block" id="block_saved_'+escapeHtml(c.cn)+'"><h3><span class="cn">'+escapeHtml(c.cn)+'</span>'+escapeHtml(c.name)+'</h3>'+(c.sections||[]).map((s,si)=>{
    const source=s.editedHtml&&typeof blocksToSource==="function"?blocksToSource(s.editedHtml):(s.content||"");
    return '<div class="section-block" id="saved_sec_'+escapeHtml(c.cn)+'_'+si+'"><h4>'+escapeHtml((version.chapters.indexOf(c)+1)+'.'+(si+1)+' '+s.t)+'<span class="done-stamp">该版已拟</span></h4>'+airSavedVersionLogicHtml(c,s)+airSavedVersionFrameworkHtml(c,s)+'<div class="body">'+airSectionPreviewHtml(c,s,si,source,version.chapters)+'</div></div>';
  }).join("")+'</div>').join("");
  pane.classList.remove("empty");
  pane.innerHTML='<div class="air-doc-head"><div class="air-doc-heading"><div class="air-doc-title">'+escapeHtml(project.name||"未命名项目")+' · 第'+Number(version.version||1)+'版报告</div><div class="air-doc-meta">历史版本只读预览 · 共 '+active.length+' 章 / '+total+' 个子标题；不会覆盖当前工作稿</div></div><div class="air-doc-actions">'+airReportVersionSelectHtml(version.id)+'<button type="button" class="air-doc-tool air-doc-current-draft">返回当前工作稿</button><button type="button" class="air-doc-tool air-doc-chat-toggle">收起对话</button><span class="air-doc-zoom"><button type="button" class="air-doc-tool air-doc-zoom-out">−</button><button type="button" class="air-doc-tool air-doc-zoom-reset"><span class="air-doc-zoom-value">100%</span></button><button type="button" class="air-doc-tool air-doc-zoom-in">＋</button></span><button type="button" class="air-doc-tool air-doc-fullscreen">全屏阅读</button><button type="button" class="air-doc-close">✕</button></div></div><div class="air-doc-outline">'+outline+'</div><div class="air-doc-scroll" id="airDocScroll">'+body+'</div>';
  const actions=pane.querySelector('.air-doc-actions'),download=document.createElement('button');
  download.type='button';download.className='air-doc-tool air-doc-download';download.dataset.reportVersionId=version.id;download.textContent='下载本版 Word（V'+Number(version.version||1)+'）';actions?.prepend(download);
  airSetDocVisible(true);airApplyDocViewState();
}
function airUpdateChapterChipStatus(cn){
  const chip = document.querySelector('.air-doc-outline .chip[data-cn="'+cn+'"]');
  if(!chip) return;
  const blocks = document.querySelectorAll('#block_'+cn+' .section-block');
  let done=0, failed=0, gen=0;
  blocks.forEach(b=>{ const st=b.dataset.status; if(st==="done") done++; else if(st==="failed") failed++; else if(st==="gen") gen++; });
  chip.classList.remove("state-gen","state-done","state-failed");
  if(failed>0 && done+failed===blocks.length) chip.classList.add("state-failed");
  else if(done===blocks.length && blocks.length) chip.classList.add("state-done");
  else if(gen>0 || done>0) chip.classList.add("state-gen");
}
function airScrollToChapter(cn){
  const el = document.getElementById("block_"+cn);
  if(el)el.querySelectorAll('[data-air-deferred="1"]').forEach(airHydratePreviewSection);
  if(el) el.scrollIntoView({behavior:"smooth", block:"start"});
}
function airSectionPreviewHtml(chapter,section,si,source,sourceChapters=chapters){
  const html=renderContent(source===undefined?airSectionDisplayContent(chapter,section):source);
  if(!window.ReportSectionLayout?.normalizeHeadings)return html;
  const box=document.createElement('div');box.innerHTML=html;
  ReportSectionLayout.normalizeHeadings(box,{chapter:chapter.name,section:section.t,number:(sourceChapters.indexOf(chapter)+1)+'.'+(si+1)});
  return box.innerHTML;
}
function airSectionDisplayContent(chapter,section){
  const base=section.editedHtml&&typeof blocksToSource==="function"?blocksToSource(section.editedHtml):(section.content||"");
  if(!window.ReportLogicCore?.ensureMissingMarkers)return base;
  const state=airSectionMaterialState(chapter,section);
  return ReportLogicCore.ensureMissingMarkers(base,state.rules,airMaterialContext());
}
function airReportStructureKey(value){
  return JSON.stringify((value||[]).map(c=>({cn:c.cn,name:c.name,sections:(c.sections||[]).map(s=>({t:s.t,numeric:!!s.numeric}))})));
}
async function airSyncOfficialHousingLogic(){
  if(domainKey!=="baozhang_gaibao"||airBusinessScenario()==="commercial_renovation"||!window.ReportLogicCore?.outline||!window.ProjectWorkflow?.mergeReportDraft)return {changed:false,impacts:[]};
  const outline=ReportLogicCore.outline("gaibao",{businessScenario:"housing_conversion"});
  if(!outline?.chapters?.length)return {changed:false,impacts:[]};
  const beforeKey=airReportStructureKey(chapters),template=outline.chapters.map(c=>({cn:c.cn,name:c.name,checked:true,sections:c.sections.map(s=>({t:s.t,numeric:!!s.numeric,content:""}))}));
  chapters=ProjectWorkflow.mergeReportDraft(template,chapters,reportDraftMergeOptions(domainKey,{businessScenario:"housing_conversion"},chapters,template));
  const changes=[];
  chapters.forEach(c=>c.sections.forEach((s,si)=>{
    if(s.pendingRevision)return;
    const rules=ReportLogicCore.match("gaibao",c.name,s.t,{projectText:[project.name,project.type,project.location,project.desc].filter(Boolean).join(" "),businessScenario:"housing_conversion"}),official=reportSectionLogicSnapshot(c,Object.assign({},s,{pendingRevision:null,logicSnapshot:null}),rules),local=s.logicSnapshot?.localOverride;
    if(local){
      if(Number(s.logicSnapshot.officialBaseVersion)!==Number(official.version)||s.structureMigrated){
        changes.push({cn:c.cn,si,force:true,reason:"住房改造正式框架已更新；本项目自定义逻辑已保留，请结合新规则复核候选稿",logicSnapshot:Object.assign({},s.logicSnapshot,{globalRequirements:official.globalRequirements,officialBaseVersion:official.version,officialUpdatedAt:official.updatedAt})});
      }
    }else changes.push({cn:c.cn,si,force:!!s.structureMigrated,reason:"经理审定的住房类非居改保框架与生成逻辑已更新",logicSnapshot:official});
  }));
  const impacts=ProjectWorkflow.markLogicImpacted(chapters,changes,"经理审定的住房类非居改保框架与生成逻辑已更新");
  chapters.forEach(c=>c.sections.forEach(s=>{s.structureMigrated=false;}));
  const structureChanged=beforeKey!==airReportStructureKey(chapters),changed=structureChanged||impacts.length>0;
  if(changed){
    projectWorkflow.reportLogicPlan={instruction:"已同步经理审定的住房类非居改保正式框架 v2",createdAt:new Date().toISOString(),impacts:impacts.map(x=>({cn:x.cn,si:x.si,title:x.title,locked:x.locked,reason:x.reason}))};
    saveDraft();airSaveState();
  }
  return {changed,structureChanged,impacts};
}
// 从首页/其它模块切回本模块时，如果本轮已经生成过内容（chapters里有正文），把预览面板重建为"已完成"态
async function airRestoreDocPaneIfNeeded(){
  if(!chapters.length) return;
  const hasContent = chapters.some(c=>c.sections.some(s=>s.content||s.editedHtml));
  if(!hasContent) return;
  let context;try{context=airCaptureRestoreContext();}catch{return;}
  if(window.ReportLogicCore){
    try{await ReportLogicCore.load(calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent");}catch(e){}
  }
  if(!context.accepts())return;
  await airSyncOfficialHousingLogic();
  if(!context.accepts())return;
  airBuildDocPane();
  chapters.filter(c=>c.checked).forEach(c=>{
    c.sections.forEach((s,si)=>{
      const el = document.getElementById('sec_'+c.cn+'_'+si);
      if(!el || !(s.content||s.editedHtml)) return;
      el.dataset.status = "done";
      el.classList.remove("pending");
      airRenderCompletedSection(c,s,si);
    });
    airUpdateChapterChipStatus(c.cn);
  });
}

function airProgressCardHtml(m){
  const delivery=typeof airReportLengthDelivery==='function'?airReportLengthDelivery():null;
  const current=m===aiReportProgressMsg,short=current&&delivery?.applicable&&delivery.status!=='within-range';
  const initial=current?window.ReportInitialDeliveryRuntime?.status?.():null;
  const pct = m.total? Math.round(m.done/m.total*100) : 0;
  let actions = "";
  if(m.active) actions = '<button class="btn ghost air-progress-btn air-stop-btn">⏸ 停止生成</button>';
  else if(initial?.active&&!initial.complete)actions='<button class="btn air-progress-btn air-resume-btn">▶ 继续本轮补齐和页数核对</button><button class="btn ghost air-progress-btn air-open-preview-btn">查看已保留正文</button>';
  else if(m.stopped&&m.total>m.done) actions = (m.recoveredFromMismatch&&airCompletedVersionForProgress(m)?'<button class="btn ghost air-progress-btn air-open-completed-version">📄 查看上一完整版本</button>':'')+'<button class="btn air-progress-btn air-resume-btn">▶ 继续'+(m.recoveredFromMismatch?'第二轮':'生成')+'剩余 '+(m.total-m.done)+' 节</button>';
  else actions = '<button class="btn air-progress-btn air-open-preview-btn">📄 查看已有报告</button><button class="btn ghost air-progress-btn air-regenerate-btn">🔒 重新生成全部</button>';
  const label = m.active?(m.deliveryPhase&&typeof reportInitialDeliveryProgressCopy==='function'?reportInitialDeliveryProgressCopy({phase:m.deliveryPhase,reason:m.deliveryReason}):"⏳ 正在起草，可在右侧实时查看…"):(initial?.active&&!initial.complete?'正文已保留，整篇尚待核对':short&&m.total===m.done?'⚠ 正文已保存，篇幅尚未达到确认范围':m.recoveredFromMismatch?"⚠ 已识别为后续一轮未完成稿":(m.stopped&&m.total>m.done? "⏸ 已暂停" : "✅ 本轮生成已完成"));
  const versionNo=Number(m.reportVersion||m.targetReportVersion)||0,versionLabel=versionNo?'报告第'+versionNo+'版 · ':'';
  return '<div class="air-progress-card"><div style="flex:1; min-width:180px;">'
    +'<div class="air-progress-text">'+versionLabel+label+'　已完成 '+m.done+'/'+m.total+(m.failed?'（失败 '+m.failed+'）':'')+'</div>'
    +'<div class="air-progress-bar"><div class="air-progress-bar-fill" style="width:'+pct+'%;"></div></div>'
    +'</div><div class="air-progress-actions">'+actions+'</div></div>';
}

/* 测算和起草报告是两步：这张卡片是测算和生成之间的停顿点，人工确认数字没问题了再往下点。 */
function airGenConfirmHtml(){
  if(airGenerationFlowLocked()||airStageAtLeast("generating")) return '<div class="air-card air-step-done"><b>✓ 已进入可研生成阶段</b><span>旧生成向导已锁定；请从报告独立模块继续修订，未完成小节可使用续写入口。</span></div>';
  const logic=window.ReportLogicCore?ReportLogicCore.overview(calcType||(calcResult&&calcResult.__ctype)||rptCtype,{businessScenario:airBusinessScenario()}):null;
  return '<div class="air-card">'+(logic?'<div class="air-step-done" style="margin-bottom:10px;"><b>✓ 已接入公司逐小节生成逻辑 v'+logic.version+'</b><span>'+logic.chapterCount+'章 / '+logic.ruleCount+'项；生成、材料提示和复核共用同一规则ID。</span></div>':'')
    +'<div style="display:flex;gap:8px;flex-wrap:wrap;">'+(logic?'<button class="btn" id="airCheckMaterials">先检查'+logic.chapterCount+'章所需材料 →</button><button class="btn ghost air-start-gen">资料暂缺，带缺口标记生成</button>':'<button class="btn air-start-gen">确认，开始可研生成 →</button>')+'</div>'
    +'<div style="margin-top:8px; font-size:11.5px; color:var(--ink-soft);">建议先检查材料完整性。知识库、网上检索、数据接口和测算结果由系统尽量补齐；必须人工提供的资料会按章列出。即使继续生成，缺失处也只会标“待补”，不会编造。</div></div>';
}

function airOpenCalcDetails(){
  return airStartFullCalc(true);
}

function airCalculationRouteHtml(){
  const mode=aiReportCalculationMode;
  return '<div class="air-card" id="airCalculationRoutes"><b>财务测算方式</b><div class="actions"><button type="button" class="btn '+(mode==='quick'?'':'ghost')+'" id="airChooseQuickCalc" aria-pressed="'+(mode==='quick')+'">关键参数输入</button><button type="button" class="btn '+(mode==='full'?'':'ghost')+'" id="airChooseFullCalc" aria-pressed="'+(mode==='full')+'">全量参数测算（推荐）</button><button type="button" class="btn" id="airStartFullCalc">进入全量财务测算 →</button></div><div style="font-size:12px;color:var(--ink-soft);">'+(mode==='full'?'逐项核对完整参数，可引用经验项目。结果需明确采用后才用于本可研。':'核对关键参数，其余沿用推荐值；适合快速初测，仍需核实默认值和来源。')+' 已有报告正文不会被自动改写。</div></div>';
}

async function airReadFieldRent(selection,type){
  const scope=calcAirScope().research;
  if(type!=='gaibao'||airBusinessScenario()==='commercial_renovation')throw new Error('项目数据库租金目前适用于住房改造测算');
  if(!scope||scope.researchId!==selection.researchId||scope.runId!==selection.runId||scope.epoch!==selection.epoch)throw new Error('研究或轮次已变化，请重新打开项目数据库');
  const query=new URLSearchParams({view:'adoption',researchId:scope.researchId,runId:scope.runId});
  const response=await fetch('/api/feasibilityfields?'+query,{headers:authHeaders(),cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('项目数据库租金读取失败，请核对登录和研究权限后重试');
  const data=await response.json(),rent=data.adoption;
  if(!data.ok||data.epoch!==scope.epoch||JSON.stringify(calcAirScope().research)!==JSON.stringify(scope)||!rent||rent.code!=='T015.proposed_rent'||rent.pricingScope!=='uniform_project'||rent.version!==selection.version||typeof rent.value!=='number'||!Number.isFinite(rent.value)||rent.value<0)
    throw new Error('已确认的统一租金、版本或研究身份已变化，请回到项目数据库核对');
  return {...rent,...scope};
}

async function airStartFullCalc(viewResult=false,fieldSelection=null){
  if(aiReportFullCalcBusy)return;
  aiReportFullCalcBusy=true;
  try{
    const scope=JSON.stringify(calcAirScope());
    if(!aiReportChatLoaded)await airLoadState();
    if(scope!==JSON.stringify(calcAirScope()))throw new Error('项目或研究轮次已切换，请重新进入测算');
    if(aiReportRestoreLoading||aiReportRestoreError||aiReportBusy)throw new Error('当前可研仍在读取或处理，请完成后再进入测算');
    if(window.ResearchUI?.active()){const token=ResearchUI.capture('calculation');await ResearchUI.guard(token);}
    else if(typeof projectCanEdit==='function'&&!projectCanEdit())throw new Error('当前项目没有编辑权限');
    if(scope!==JSON.stringify(calcAirScope()))throw new Error('项目或研究轮次已切换');
    const type=aiReportSuggested?.calcType||calcResult?.__ctype||aiReportExtracted?.calcType||calcType;
    if(!['gaibao','rent','sale'].includes(type)||!(aiReportExtracted?.projectName||project?.name))throw new Error('请先填写并确认当前项目名称和测算类型');
    const inputBaseline=JSON.stringify(calcParams||null),snapshotBaseline=projectWorkflow?.currentCalcSnapshotId||null;
    const seedBaseline=JSON.stringify(calcParams||aiReportSuggested?.params||{});
    const fieldPlan=fieldSelection?.fieldPlan;
    const fieldRent=fieldSelection&&!fieldPlan?await airReadFieldRent(fieldSelection,type):null;
    let fieldParams=null;
    if(fieldPlan){
      if(type!=='gaibao')throw new Error('此字段取数标准只适用于非居改保测算。');
      const fresh=await window.GaibaoSectionDataUI.databaseContext();
      const applied=window.GaibaoFieldFinance.applyPlan(fieldPlan,{scope:fresh.context.scope,version:fresh.database.version,params:calcParams||aiReportSuggested?.params||{},approvedReplacements:fieldSelection.approvedReplacements});
      if(!applied.ok)throw new Error(applied.errors.map(e=>e.message).join('\n'));
      fieldParams=applied.params;
    }
    if(scope!==JSON.stringify(calcAirScope()))throw new Error('项目或研究轮次已切换');
    if(!currentProjectId&&!window.ResearchUI?.active()){currentProjectId=genProjectId();rememberActiveProjectId(currentProjectId);}
    const expectedScope=JSON.stringify(calcAirScope());
    aiReportCalculationMode='full';
    if(await airSaveState()===false)throw new Error('可研会话保存未成功，未跳转；请重试保存，原数据仍保留');
    if(JSON.stringify(calcAirScope())!==expectedScope)throw new Error('保存期间项目或研究轮次已变化');
    if(JSON.stringify(calcParams||null)!==inputBaseline||JSON.stringify(calcParams||aiReportSuggested?.params||{})!==seedBaseline||
      (projectWorkflow?.currentCalcSnapshotId||null)!==snapshotBaseline)throw new Error('准备测算期间参数或采用版本已改变，请重新打开并预览；新参数已保留。');
    const ticket={version:2,scope:calcAirScope(),type,projectName:aiReportExtracted?.projectName||project.name,
      baseline:JSON.stringify(calcParams||null),snapshotId:projectWorkflow?.currentCalcSnapshotId||null,createdAt:Date.now(),
      ...(fieldRent?{fieldRentSelection:{...calcAirScope().research,version:fieldRent.version}}:{}),...(fieldPlan?{fieldPlan}: {})};
    sessionStorage.setItem('studyreport:calc-air-handoff:v2',JSON.stringify(ticket));
    const seed=calcParams||aiReportSuggested?.params||{};
    calcType=type;scParams=JSON.parse(JSON.stringify(fieldParams||seed));if(fieldRent)scParams.rent=fieldRent.value;
    scResult=!fieldRent&&!fieldPlan&&viewResult&&calcResult?JSON.parse(JSON.stringify(calcResult)):null;scStep=scResult?2:1;
    calcDraftContext=calcDraftKey();calcDraftFields=null;calcDraftError='';calcExperienceSource=null;pgSelectedKey=null;pgJointCache=null;aiChat=[];
    calcSaveDraft();appMode='calc';
    if(await saveDraft(true)===false){appMode='aireport';throw new Error('测算接续状态未保存，请重试；原可研数据仍保留');}
    if(JSON.stringify(calcAirScope())!==expectedScope)throw new Error('保存期间项目已变化，未打开旧测算');
    renderTOC();renderSheet();return true;
  }catch(e){alert(e.message);}finally{aiReportFullCalcBusy=false;}
}

async function airReturnFromFullCalc(adopt){
  if(aiReportFullCalcBusy)return;
  const ticket=calcAirTicket();
  if(!ticket)return alert('测算关联的账号、项目或研究轮次已变化。原结果仍保留，请从目标可研重新进入测算。');
  aiReportFullCalcBusy=true;
  const pending={type:calcType,params:scParams&&JSON.parse(JSON.stringify(scParams)),result:scResult,source:calcExperienceSource};
  const stillCurrent=()=>JSON.stringify(ticket.scope)===JSON.stringify(calcAirScope())&&calcAirTicket()?.createdAt===ticket.createdAt;
  try{
    if(!aiReportChatLoaded)await airLoadState();
    if(!stillCurrent())throw new Error('项目或研究轮次已切换，未采用旧结果');
    if(aiReportRestoreLoading||aiReportRestoreError)throw new Error('可研会话读取未完成，未采用结果；请重试读取');
    if(!adopt){
      if(ticket.adopted)throw new Error('本次结果已确认采用，但保存尚未完成。请重试“采用本次结果”完成保存，不能当作未采用退出。');
      appMode='aireport';
      if(await saveDraft(true)===false){appMode='calc';throw new Error('返回状态未保存，请重试；原可研测算未改变');}
      if(!stillCurrent())throw new Error('返回期间项目已变化，未打开旧可研');
      calcType=ticket.type;calcAirClearTicket();renderTOC();renderSheet();return;
    }
    if(!pending.params||!pending.result||scStep!==2)throw new Error('请先执行完整测算，并在结果页核对后采用');
    if(pending.type!==ticket.type)throw new Error('测算类型与当前可研不一致，请返回原项目对应类型重新测算');
    if(JSON.stringify(calcParams||null)!==ticket.baseline||(projectWorkflow?.currentCalcSnapshotId||null)!==ticket.snapshotId)throw new Error('当前可研测算版本已经改变，未覆盖新版本；请重新进入测算');
    const token=window.ResearchUI?.active()?ResearchUI.capture('calculation'):null;
    if(token)await ResearchUI.guard(token);
    let fieldRent=ticket.fieldRentSelection&&!ticket.adopted?await airReadFieldRent(ticket.fieldRentSelection,pending.type):null;
    let fieldInputs=null;
    if(ticket.fieldPlan&&!ticket.adopted){
      const fresh=await window.GaibaoSectionDataUI.databaseContext();
      const frozen=window.GaibaoFieldFinance.freezePlan(ticket.fieldPlan,{scope:fresh.context.scope,version:fresh.database.version,params:pending.params});
      if(!frozen.ok)throw new Error(frozen.errors.map(e=>e.message).join('\n'));
      fieldInputs=frozen.fieldInputs;
    }
    if(fieldRent&&pending.params.rent!==fieldRent.value)throw new Error('测算租金与所选数据库版本不一致，请在数据库确认新值或重新带入原值后再采用');
    if(!stillCurrent())throw new Error('权限核查期间项目或研究轮次已切换');
    if(JSON.stringify(calcParams||null)!==ticket.baseline||(projectWorkflow?.currentCalcSnapshotId||null)!==ticket.snapshotId)throw new Error('权限核查期间可研测算版本已经改变，未覆盖新版本');
    if(token?!ResearchUI.editable():typeof projectCanEdit==='function'&&!projectCanEdit())throw new Error('当前项目没有编辑权限，未采用测算');
    const result=runCalcEngine(pending.type,pending.params);result.__ctype=pending.type;
    if(JSON.stringify(result.summary)!==JSON.stringify(pending.result.summary))throw new Error('参数或计算版本已变化，请重新执行测算后核对结果');
    if(!confirm('确认将本次完整测算用于「'+ticket.projectName+'」的 AI 可研？\n将保留原报告正文，仅标记受影响章节待复核；不会自动生成报告。'))return;
    if(!stillCurrent())throw new Error('项目已切换，未采用测算');
    if(!ticket.adopted){
      const before=calcParams||{},changed=[...new Set([...Object.keys(before),...Object.keys(pending.params)])].filter(k=>JSON.stringify(before[k])!==JSON.stringify(pending.params[k]));
      // A recalculation with unchanged rent can retain the evidence the user already adopted.
      const previousSnapshot=projectWorkflow.calcSnapshots?.find(s=>s.id===ticket.snapshotId);
      const previousRent=previousSnapshot?.fieldRent;
      const scope=ticket.scope.research;
      if(!fieldRent&&previousRent&&scope&&previousRent.value===pending.params.rent&&before.rent===pending.params.rent&&
        previousRent.researchId===scope.researchId&&previousRent.runId===scope.runId&&previousRent.epoch===scope.epoch)fieldRent=previousRent;
      if(!fieldInputs&&previousSnapshot?.fieldInputs&&token&&
        ['area','units','deco'].every(k=>previousSnapshot.params[k]===pending.params[k])&&
        ['userId','researchId','runId','epoch'].every(k=>previousSnapshot.fieldInputs.scope[k]===token[k])){
        fieldInputs=JSON.parse(JSON.stringify(previousSnapshot.fieldInputs));
      }
      calcType=pending.type;calcParams=JSON.parse(JSON.stringify(pending.params));calcResult=result;aiReportCalculationMode='full';aiReportParamsConfirmed=true;
      const prior=aiReportSuggested||{};
      const sources={};for(const key of Object.keys(calcParams)){
        const unchanged=JSON.stringify(before[key])===JSON.stringify(calcParams[key]);
        const priorSource=prior.sources?.[key];
        sources[key]=unchanged&&priorSource&&priorSource.sourceCode!=='confirmed_field_database'?priorSource:{from:'全量参数界面人工确认（不代表外部资料已核实）',sourceCode:'manual_full_calculation',requiresManualConfirmation:false};
      }
      if(fieldRent)sources.rent={from:'本研究项目数据库，已确认统一租金 V'+fieldRent.version,sourceCode:'confirmed_field_database',requiresManualConfirmation:false};
      if(fieldInputs)for(const key of ['area','units','deco'])sources[key]={from:'本研究已确认字段 V'+fieldInputs.version+'；'+fieldInputs.selection.scopeNote,sourceCode:'confirmed_field_database',requiresManualConfirmation:false};
      aiReportSuggested={...prior,calcType,params:JSON.parse(JSON.stringify(calcParams)),sources,keyFields:prior.keyFields||[],requiredFields:prior.requiredFields||[],calculationMode:'full'};
      const snap=ProjectWorkflow.createCalcSnapshot(projectWorkflow,calcType,calcParams,calcResult,{reason:'AI可研采用全量参数测算',confirmedBy:typeof getUser==='function'?getUser():''});
      if(fieldRent)snap.fieldRent=fieldRent;
      if(fieldInputs)snap.fieldInputs=fieldInputs;
      snap.inputMode='full';snap.experienceSource=pending.source?{recordId:pending.source.record.id,revision:pending.source.record.revision,projectName:pending.source.record.projectName||pending.source.record.name||'',role:'参考初值，最终参数见快照'}:null;
      ProjectWorkflow.markImpacted(chapters,changed,'已采用全量财务测算，正文保留原稿，财务相关内容待复核');
      aiReportChat=aiReportChat.filter(m=>!['calcResult','genConfirm'].includes(m.kind));
      const summary=result.summary,fmt=x=>x==null?'—':Number(x).toLocaleString('zh-CN',{maximumFractionDigits:4});
      airPush({role:'assistant',kind:'calcResult',content:'已采用全量参数测算 V'+snap.version+'：IRR '+fmt(summary.irr)+'%，总收入 '+fmt(summary.totalIncome)+' 万元，净利润 '+fmt(summary.totalNetProfit)+' 万元，累计净现值 '+fmt(summary.totalNpv)+' 万元。\n参数、来源和计算快照已保留；原报告正文未覆盖。'});
      if(!airGenerationFlowLocked())airPush({role:'assistant',kind:'genConfirm'});
      airRepairFlowCards();
      ticket.adopted=true;ticket.baseline=JSON.stringify(calcParams);ticket.snapshotId=snap.id;
      sessionStorage.setItem('studyreport:calc-air-handoff:v2',JSON.stringify(ticket));
    }
    appMode='aireport';
    const saved=await saveDraft(true);
    if(!stillCurrent())throw new Error('保存期间项目已变化，未跳转');
    if(saved===false||await airSaveState()===false)throw new Error('本次采用尚未确认保存成功，结果仍保留；请重试“采用本次结果”，不会重复创建版本。暂勿刷新或生成报告。');
    if(!stillCurrent())throw new Error('保存期间项目或研究轮次已变化，未跳转');
    calcAirClearTicket();appMode='aireport';renderTOC();renderSheet();
  }catch(e){if(stillCurrent())appMode='calc';alert(e.message);}finally{
    if(stillCurrent()){scParams=pending.params;scResult=pending.result;calcExperienceSource=pending.source;if(appMode==='calc')calcType=pending.type;}
    aiReportFullCalcBusy=false;
  }
}

function airOpenCalcExperienceLibrary(){
  if(!window.CalcExperienceLibrary){alert("财务测算经验库组件尚未加载，请刷新页面后重试。");return;}
  const extracted=aiReportExtracted||{},type=(aiReportSuggested&&aiReportSuggested.calcType)||(calcResult&&calcResult.__ctype)||calcType||extracted.calcType||"gaibao";
  CalcExperienceLibrary.open({
    projectId:currentProjectId||"",
    projectName:extracted.projectName||(project&&project.name)||"当前测算项目",
    projectType:type,
    region:extracted.location||(project&&project.location)||"",
    baseYear:extracted.startYear||new Date().getFullYear(),
    params:calcParams||{},
    summary:(calcResult&&calcResult.summary)||{},
    paramMeta:(aiReportSuggested&&aiReportSuggested.paramMeta)||{}
  });
}

function airMaterialContext(){
  const evidenceByRule={};
  (Array.isArray(kbEntries)?kbEntries:[]).forEach(entry=>{
    const ids=Array.isArray(entry.ruleIds)?entry.ruleIds:[];
    ids.forEach(id=>{
      if(!evidenceByRule[id])evidenceByRule[id]=[];
      evidenceByRule[id].push({kind:"all",title:entry.title||entry.fileName||"项目上传材料",source:"project_upload"});
    });
  });
  const web=window.WebResearch?.materialContext?.()||{hasWebEvidence:false,evidenceByRule:{}};
  Object.entries(web.evidenceByRule||{}).forEach(([id,rows])=>{if(!evidenceByRule[id])evidenceByRule[id]=[];evidenceByRule[id].push(...rows);});
  const entries=Array.isArray(kbEntries)?kbEntries:[],hasKnowledge=entries.some(x=>x.source==="rag"||x.source==="knowledge_base"||x.kind==="wiki"),hasProviderData=entries.some(x=>x.source==="provider"||x.kind==="provider"||x.provider),hasManualMaterial=entries.some(x=>x.source==="project_upload"||x.fileName||x.ruleIds?.length);
  return {businessScenario:airBusinessScenario(),location:project.location||aiReportExtracted?.location||"",hasKnowledge,hasWebEvidence:!!web.hasWebEvidence,hasProviderData,hasManualMaterial,hasCalculation:!!(calcParams&&calcResult),hasDerivedSection:chapters.some(c=>c.sections.some(s=>!!(s.content||s.editedHtml))),evidenceByRule,requirementOverrides:web.requirementOverrides||{}};
}
async function airCheckWholeReportMaterials(){
  if(!window.ReportLogicCore)return airPush({role:"assistant",kind:"text",content:"逐小节生成逻辑模块未加载，暂时无法检查材料。"});
  const context=airCaptureMaterialContext(),type=context.type;
  let inventory;try{inventory=await airPrepareMaterialInventory(type,context);}catch(error){if(context.accepts())airPush({role:"assistant",kind:"text",content:"材料清单暂未读取完成："+error.message});return;}
  if(!inventory.total)return airPush({role:"assistant",kind:"text",content:"当前项目类型还没有已发布的逐小节生成逻辑，可先按原流程生成。"});
  aiReportChat=aiReportChat.filter(m=>m.kind!=="materialCheck");airPush({role:"assistant",kind:"materialCheck",inventory});airSaveState();
}
function airSupplementaryRequirementsHtml(inv){
  if(!inv.fieldCount)return '';
  const pending=inv.summary?.pendingConditions||0,gaps=inv.supportingGaps||[];
  return '<div class="air-fixed-source-notes"><p>按统一标准核对 '+inv.fieldCount+' 个字段；同一字段可服务多个小节。'+(pending?'还有 '+pending+' 类适用条件待确认，请打开指标清单处理。':'')+'</p>'+
    (gaps.length?'<details><summary>另有 '+gaps.length+' 项配套资料需核对原件</summary><ul>'+gaps.map(g=>'<li>'+escapeHtml(g.chapter+' / '+g.section+'：'+g.title)+'</li>').join('')+'</ul><p>字段填齐不能代替这些原件核对。生成时仍会保留待补提示。</p></details>':'')+'</div>';
}
function airMaterialCheckHtml(m){
  const inv=m.inventory||{summary:{},chapters:[]},sum=inv.summary||{},labels={knowledge_base:"知识库检索",web_search:"网上检索",provider:"数据接口",calculation_engine:"测算引擎",manual_upload:"人工上传",derived_section:"其他章节",system_rule:"系统规则",unclassified:"来源待确认"};
  const batch=window.WebResearch?.batchStatus?.(),batchLabel=batch?(batch.status==="completed"?"🌐 查看批量检索结果（"+batch.done+"/"+batch.total+"）":batch.status==="paused"?"🌐 批量检索已暂停（"+batch.done+"/"+batch.total+"）":"🌐 查看批量检索进度（"+batch.done+"/"+batch.total+"）"):(sum.pendingWeb?"🌐 自动批量检索网上缺口（"+sum.pendingWeb+"）":"🌐 查看已保存检索来源");
  const stat=(num,label,color)=>'<div style="border:1px solid var(--line);border-radius:8px;padding:9px 11px;background:#fff;"><b style="display:block;font-size:18px;color:'+color+';">'+(num||0)+'</b><span style="font-size:11px;color:var(--ink-soft);">'+label+'</span></div>';
  const rowHtml=item=>{const status=item.status==='not_applicable'?'<span>— 已确认不适用</span>':item.status==='condition_pending'?'<span style="color:#986300;">待确认是否适用</span>':item.ready?'<span style="color:var(--ok-green);">✓ 已确认找到</span>':'<span style="color:var(--red);">● 待补充/待检索</span>';const kinds=(item.sourceKinds||[]).length?item.sourceKinds:["unclassified"];const channels=kinds.map(kind=>'<span style="display:inline-block;border:1px solid '+(item.missing.includes(kind)?'#e6a5a0':'#b7ddc6')+';background:'+(item.missing.includes(kind)?'#fff0ef':'#edf8f1')+';color:'+(item.missing.includes(kind)?'var(--red)':'var(--ok-green)')+';padding:1px 5px;border-radius:8px;margin:1px;font-size:10.5px;">'+escapeHtml(labels[kind]||kind)+'</span>').join(""),req=item.dataRequirement||null,reqHtml=req?'<div style="color:var(--ok-green);margin-top:4px;">'+escapeHtml(airRequirementSummary(req))+'</div>':'',web=item.missing.includes("web_search")&&req?.webAllowed?'<button type="button" class="air-web-search" data-rule-id="'+escapeHtml(item.ruleId)+'" data-chapter="'+escapeHtml(item.chapter)+'" data-section="'+escapeHtml(item.section||item.title)+'" data-query="'+escapeHtml(req.query)+'" data-requirement-schema="'+encodeURIComponent(JSON.stringify(req))+'" data-required-sources="'+escapeHtml(item.requiredSources)+'">🌐 精确联网</button>':'';return '<tr><td style="white-space:nowrap;">第'+item.sourceNo+'项</td><td><b>'+escapeHtml(item.title)+'</b><div style="color:var(--ink-soft);margin-top:3px;white-space:pre-line;">'+escapeHtml(item.requiredSources)+'</div>'+reqHtml+'</td><td>'+channels+'</td><td><div class="air-material-row-actions">'+status+(item.blocking?'<span style="font-size:10px;color:var(--red);">重要阻断</span>':'')+(req&&!req.fixedFieldCode?'<button type="button" class="air-refine-requirement" data-requirement="'+encodeURIComponent(JSON.stringify(req))+'">🎯 调整数据需求</button>':'')+web+'<button type="button" class="air-material-upload" data-rule-id="'+escapeHtml(item.ruleId)+'" data-chapter="'+escapeHtml(item.chapter)+'" data-section="'+escapeHtml(item.section||item.title)+'">＋ 上传补充</button></div></td></tr>';};
  const content='<div class="air-card"><div class="air-step-done" style="margin-bottom:10px;"><b>材料完整性台账 · 逻辑 v'+inv.version+'</b><span>共'+inv.total+'项、'+inv.chapters.length+'章。以下来源数量允许交叉，例如同一小节可能同时需要知识库和人工材料。</span></div>'
    +airSupplementaryRequirementsHtml(inv)
    +(aiReportCanEnhanceLogic?'<div class="air-enhance-entry-tip"><b>管理员增强模式已开启</b><span>请先生成右侧正文并持续修改；定稿后从对应小节点击“从本节成稿提炼增强规则”，AI会比较版本并交由管理员审定。</span></div>':'')
+'<div class="air-material-stats">'+stat(sum.ready,"已确认找到","var(--ok-green)")+stat(sum.system_rule,"系统规则直接生成","var(--bp)")+stat(sum.pendingKnowledge,"需从知识库检索","var(--red)")+stat(sum.pendingWeb,"需网上检索","var(--red)")+stat(sum.pendingProvider,"需调用数据接口","var(--red)")+stat(sum.pendingCalculation,"需从测算引擎取得","var(--red)")+stat(sum.pendingManual,"需人工上传","var(--red)")+'</div>'
    +'<div class="air-material-actions"><button type="button" class="btn sm ghost" id="airMaterialExpandAll">展开全部</button><button type="button" class="btn sm ghost" id="airMaterialCollapseAll">收起全部</button><button type="button" class="btn sm ghost air-material-ask" data-prompt="请把全报告'+inv.total+'项材料需求按章节列成完整Markdown表格，列出序号、材料名称、获取渠道、当前状态和是否阻断，不要省略。">让AI列完整材料表</button><button type="button" class="btn sm air-batch-web-search" id="airBatchWebSearch" '+(sum.pendingWeb||batch||window.WebResearch?.openSavedEvidence?'':'disabled')+'>'+batchLabel+'</button><button type="button" class="btn sm air-batch-material-upload" id="airBatchMaterialUpload">＋ 批量上传材料</button></div>'
    +'<div style="max-height:470px;overflow:auto;border:1px solid var(--line);border-radius:8px;">'+inv.chapters.map(g=>'<details class="air-material-chapter" style="border-bottom:1px solid var(--line);"><summary style="cursor:pointer;padding:11px 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;"><b style="min-width:210px;">'+escapeHtml(g.chapter)+'</b><span style="color:var(--ok-green);">已找到 '+g.counts.ready+'/'+g.total+'</span><span style="color:var(--red);">需知识库检索 '+g.counts.pendingKnowledge+'</span><span style="color:var(--red);">需网搜 '+g.counts.pendingWeb+'</span><span style="color:var(--red);">需接口 '+g.counts.pendingProvider+'</span><span style="color:var(--red);">需测算 '+g.counts.pendingCalculation+'</span><span style="color:var(--red);">需上传 '+g.counts.pendingManual+'</span></summary><div style="padding:0 10px 11px;"><table class="air-material-table" style="width:100%;border-collapse:collapse;font-size:11px;"><thead><tr style="text-align:left;background:#f5f8fb;"><th style="padding:7px;">序号</th><th style="padding:7px;">具体需要的内容/材料</th><th style="padding:7px;">获取渠道</th><th style="padding:7px;min-width:150px;">当前状态/补充</th></tr></thead><tbody>'+g.items.map(rowHtml).join("")+'</tbody></table><button type="button" class="btn sm ghost air-material-ask" style="margin-top:8px;" data-prompt="请把'+escapeHtml(g.chapter)+'全部材料需求列成表格，并告诉我应该先补哪几项。">询问本章补充顺序</button></div></details>').join("")+'</div>'
    +'<input type="file" id="airMaterialFile" accept=".txt,.md,.doc,.docx,.pdf,.xlsx,.xls,.csv" multiple hidden>'
    +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">'+(airGenerationFlowLocked()?'<span class="air-complete-pill">整篇生成向导已锁定；来源补充与检索仍可独立操作</span>':'<button class="btn air-start-gen">先联网检索并集中确认 →</button><button class="btn" id="airBackgroundSearchGenerate">后台检索并立即开始可研生成 →</button>')+'<button class="btn ghost air-material-ask" data-prompt="请按重要程度汇总全报告必须由我人工补充的材料清单，并列成表格">仅汇总人工材料</button></div><div style="font-size:11.5px;color:var(--ink-soft);margin-top:8px;">本台账展示当前逐节材料需求与来源状态；历史上传原件另见上方材料清单。补充来源不会自动覆盖已生成正文。</div></div>';
  return airPersistentCardHtml("materials","数据与材料来源","共"+(inv.total||0)+"项；待知识库"+(sum.pendingKnowledge||0)+"、待网搜"+(sum.pendingWeb||0)+"、待人工"+(sum.pendingManual||0),content,false);
}

function airCaptureMaterialContext(){
  const context=airCaptureRestoreContext(),user=typeof getUser==='function'?getUser():null;
  const type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",scenario=airBusinessScenario();
  const token=context.researchMode?ResearchUI.capture('chat'):null;
  return {type,token,accepts:()=>context.accepts()&&user===(typeof getUser==='function'?getUser():null)&&
    type===(calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent")&&scenario===airBusinessScenario()};
}
function airRequireMaterialContext(context){
  if(!context?.accepts())throw new Error('账号、项目或研究轮次已变化，请在当前项目重新操作；原材料和正文未被覆盖。');
}
async function airGuardMaterialWrite(context){
  airRequireMaterialContext(context);
  if(context.token)await ResearchUI.guard(context.token);
  else if(typeof projectCanEdit==='function'&&!projectCanEdit())throw new Error('当前项目只有查看权限，不能补充材料。');
  airRequireMaterialContext(context);
}
async function airPrepareMaterialInventory(type,context=airCaptureMaterialContext()){
  airRequireMaterialContext(context);
  await ReportLogicCore.load(type);airRequireMaterialContext(context);
  if(window.GaibaoSectionDataUI?.applicable()){
    await window.GaibaoSectionDataUI.prepare({refresh:true});airRequireMaterialContext(context);
  }
  return airCurrentMaterialInventory(type);
}
async function airRefreshMaterialInventory(context=airCaptureMaterialContext()){
  try{
    const inventory=await airPrepareMaterialInventory(context.type,context);
    airRequireMaterialContext(context);
    const card=aiReportChat.find(m=>m.kind==="materialCheck");if(card)card.inventory=inventory;
    window.GaibaoSectionDataWorkflow?.notify('review','updated','材料或来源已更新；具体字段仍按统一标准核对。');
    renderAiReportMsgs();airApplyDocMaterialStatuses();await airSaveState();return true;
  }catch(error){
    if(context.accepts())window.GaibaoSectionDataWorkflow?.notify('review','failed','清单暂未更新：'+error.message+' 请重新读取，不能据此判断资料已齐。');
    return false;
  }
}
function airCurrentMaterialInventory(type){
  if(window.GaibaoSectionDataUI?.applicable()){
    const context=window.GaibaoSectionDataUI.context();
    if(!context)throw new Error('字段清单尚未完成当前资料核对，请重新读取。');
    return window.GaibaoSectionDataSources.inventory(context,window.GaibaoSectionDataStandard,project.location||'');
  }
  return ReportLogicCore.materialInventory(type,airMaterialContext());
}
function airUpdateBatchWebButton(status){
  const button=document.getElementById("airBatchWebSearch");if(!button||!status)return;
  button.disabled=false;button.textContent=status.status==="completed"?"🌐 查看批量检索结果（"+status.done+"/"+status.total+"）":status.status==="paused"?"🌐 批量检索已暂停（"+status.done+"/"+status.total+"）":"🌐 查看批量检索进度（"+status.done+"/"+status.total+"）";
}
async function airBatchWebPreflight(continueAfter,backgroundImmediately){
  if(airGenerationFlowLocked()&&(continueAfter||backgroundImmediately)){airOpenExistingReport("🔒 已有报告正文，整篇生成向导已锁定；可以独立检索和补充来源。");return;}
  const coverage=airReportGenerationStatus();
  if(coverage.complete&&(continueAfter||backgroundImmediately)){airOpenExistingReport("🔒 已有完整可研报告，整篇重复生成已被阻止；可单独检索来源缺口。");return;}
  if(!window.WebResearch?.batchSearchGaps)return alert("批量联网检索模块未加载，请刷新页面后重试");
  const capture=airCaptureMaterialContext();
  try{
    const fieldUI=window.GaibaoSectionDataUI, indicatorBatch=!!fieldUI?.applicable();
    const inventory=indicatorBatch?null:await airPrepareMaterialInventory(capture.type,capture);
    const fixed=indicatorBatch?fieldUI.publicSearchPlan(await fieldUI.prepare({refresh:true})):null;
    airRequireMaterialContext(capture);
    if(indicatorBatch&&!fixed)throw new Error('指标清单暂未读到，无法判断该查哪些公开数据。请确认本机数据库可用后重试。');
    const items=indicatorBatch?fixed.items:inventory.items;
    if(coverage.complete&&(indicatorBatch?!items.length:!inventory.summary?.pendingWeb)){if(window.WebResearch.openSavedEvidence)await window.WebResearch.openSavedEvidence();return;}
    window.GaibaoSectionDataWorkflow?.notify('search','running','按固定字段标准检索公开缺口；项目专属资料仍需上传。');
    await window.WebResearch.batchSearchGaps(items,{indicatorBatch,continueAfter:!!continueAfter&&!backgroundImmediately&&!airGenerationFlowLocked(),openReview:!backgroundImmediately,onProgress:status=>{if(capture.accepts())airUpdateBatchWebButton(status);},onAdopt:()=>airRefreshMaterialInventory(capture),onContinue:()=>{if(capture.accepts()&&!airGenerationFlowLocked())return aiReportStartGenerate();}});
    if(capture.accepts()&&backgroundImmediately)await aiReportStartGenerate();
  }
  catch(error){if(capture.accepts())alert("批量联网检索未完成："+error.message);}
}

async function airRecognizeLocalPdfPage(page, signal){
  const viewport=page.getViewport({scale:1});
  const scaled=page.getViewport({scale:Math.min(2.5,2400/Math.max(viewport.width,viewport.height))});
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(scaled.width);canvas.height=Math.ceil(scaled.height);
  const render=page.render({canvasContext:canvas.getContext('2d'),viewport:scaled});
  const cancel=()=>render.cancel();
  signal.addEventListener('abort',cancel,{once:true});
  try{
    await render.promise;
    const dataBase64=canvas.toDataURL('image/jpeg',0.9).split(',')[1];
    const response=await fetch('/api/local-ocr',{method:'POST',redirect:'error',signal,
      headers:Object.assign({'Content-Type':'application/json'},authHeaders()),body:JSON.stringify({dataBase64})});
    if([401,403,404,405,501].includes(response.status))throw Object.assign(new Error('当前无法使用本机OCR'),{ocrUnavailable:true});
    if(!response.ok)return null;
    const result=await response.json();
    return result.ok?result:null;
  }finally{
    signal.removeEventListener('abort',cancel);
    canvas.width=0;canvas.height=0;
  }
}
async function airParseProjectMaterial(file){
  try{
    if(!window.ProjectMaterialReading)await loadScript('project-material-reading.js?v=20261124.1');
    const reader=window.ProjectMaterialReading,lower=String(file.name||"").toLowerCase();
    if(/\.(txt|md)$/.test(lower))return reader.finish(await file.text());
    if(lower.endsWith(".doc")){
      if(Number(file.size||0)>12*1024*1024)throw new Error("旧版 Word 单文件不能超过12MB");
      const response=await fetch("/api/aireport",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"parseLegacyDoc",name:file.name,dataBase64:await airFileToBase64(file)})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok)throw new Error(data.error||"旧版 Word 解析失败，请另存为 .docx 后重试");
      const plain=String(data.text||"").replace(/(?:^|\r?\n)…（超长材料已保留前8万字）\s*$/,'');
      return reader.finish(plain,data.truncated?{originalCharacters:Number(data.originalCharacters)||0,reasonCodes:['text_limit']}:{});
    }
    if(lower.endsWith(".docx")){
      if(!window.mammoth)await loadScript("mammoth.min.js");
      const buffer=await file.arrayBuffer(),reasonCodes=[];
      let embeddedImages=0;
      try{
        const result=await window.mammoth.convertToHtml({arrayBuffer:buffer},{convertImage:window.mammoth.images.imgElement(async()=>{embeddedImages++;return {};})});
        if(result.messages?.length)reasonCodes.push('office_parse_warnings');
        if(embeddedImages)reasonCodes.push('office_embedded_images');
        const parsedBody=new DOMParser().parseFromString(result.value||"",'text/html').body;
        return reader.finish(reader.flattenWordBody(parsedBody),{reasonCodes});
      }catch{
        const result=await window.mammoth.extractRawText({arrayBuffer:buffer});
        return reader.finish(result.value,{reasonCodes:['office_parse_warnings']});
      }
    }
    if(lower.endsWith(".pdf")){
      if(!window.pdfjsLib)await loadScript("pdf.min.js");
      const library=window.pdfjsLib;
      library.GlobalWorkerOptions.workerSrc="pdf.worker.min.js";
      const task=library.getDocument({data:await file.arrayBuffer(),isEvalSupported:false});
      try{
        const pdf=await task.promise;
        const imageOps=new Set(Object.entries(library.OPS||{}).filter(([name])=>/^paint.*Image/.test(name)).map(([,code])=>code));
        const local=['localhost','127.0.0.1','[::1]'].includes(window.location?.hostname)&&typeof getToken==='function'&&getToken();
        const ocrDeadline=Date.now()+45000;
        const recognizePage=local?async page=>{
          const remaining=ocrDeadline-Date.now();
          if(remaining<=0)return null;
          return airRecognizeLocalPdfPage(page,AbortSignal.timeout(Math.min(15000,remaining)));
        }:undefined;
        return await reader.readPdf(pdf,{imageOps,recognizePage});
      }finally{
        if(typeof task.destroy==='function')await task.destroy().catch(()=>{});
      }
    }
    if(/\.(xlsx|xls|csv)$/.test(lower)){
      if(!window.XLSX)await loadScript("xlsx.full.min.js");
      const dateNF='yyyy-mm-dd';
      const wb=window.XLSX.read(await file.arrayBuffer(),{type:"array",cellFormula:true,cellDates:true,sheetStubs:true,dateNF,raw:lower.endsWith('.csv')});
      return reader.readWorkbook(wb,sheet=>window.XLSX.utils.sheet_to_csv(sheet,{dateNF}));
    }
    throw new Error("暂不支持该格式，请选择 Word、PDF、Excel、CSV、TXT 或 Markdown");
  }catch(error){
    return {content:'',readError:String(error?.message||'文件暂时无法读取').slice(0,180),
      readCoverage:{status:'unknown',reasonCodes:['file_read_failed','empty_text'],originalCharacters:0,returnedCharacters:0}};
  }
}
function airMaterialReadBrief(file){
  const coverage=file?.readCoverage;
  if(!coverage)return '旧材料，未记录读取是否完整';
  const parts=[];
  if(coverage.unreadPages?.length)parts.push('第 '+coverage.unreadPages.slice(0,16).join('、')+' 页'+(coverage.unreadPages.length>16?'等 '+coverage.unreadPages.length+' 页':'')+'未读到文字');
  if(coverage.sparsePages?.length)parts.push('第 '+coverage.sparsePages.slice(0,16).join('、')+' 页'+(coverage.sparsePages.length>16?'等 '+coverage.sparsePages.length+' 页':'')+'只读到少量文字，图像内容待核对');
  if(coverage.ocrPages?.length)parts.push(coverage.ocrPages.length+' 页经本机OCR识别，数字请核对原件');
  if(coverage.reasonCodes?.includes('text_limit'))parts.push('材料超长，仅保留前 '+Number(coverage.returnedCharacters||0).toLocaleString('zh-CN')+' 字供识别');
  if(coverage.reasonCodes?.includes('office_parse_warnings'))parts.push('Word 部分内容可能未读全');
  if(coverage.reasonCodes?.includes('office_embedded_images'))parts.push('Word 中的图片文字仍需核对');
  if(coverage.reasonCodes?.includes('sheet_formula_value_unavailable'))parts.push('部分 Excel 公式没有已保存的结果，请在 Excel 重算并保存');
  if(coverage.unreadPages?.length)parts.push('若原件是扫描件，可转成可搜索 PDF 后再读取');
  if(file.readError)parts.push(file.readError);
  if(coverage.status==='unknown'&&!parts.length)parts.push('未读到文字，可以核对原件或上传可搜索版本');
  return parts.join('；')||(coverage.status==='complete'?'已提取可读文字':'部分内容仍需核对');
}
function airMaterialReadGaps(files){
  const gaps=files.filter(file=>file.readCoverage&&file.readCoverage.status!=='complete');
  return gaps.length?' '+gaps.map(file=>file.fileName+'（'+airMaterialReadBrief(file)+'）').join('；')+'。':'';
}
function airInitialMaterialExcerpt(text,limit){
  const raw=String(text||""),lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),keywords=/项目|地块|地址|地点|坐落|位置|街道|社区|道路|区|建设单位|委托单位|业主|改造|保障房|公租房|保租房|商业|出租|出售|面积|开工|工期|土地性质/;
  const selected=[],seen=new Set();
  [...lines.filter(x=>keywords.test(x)),...lines.slice(0,35)].forEach(line=>{const value=line.slice(0,500);if(value&&!seen.has(value)){seen.add(value);selected.push(value);}});
  return selected.join("\n").slice(0,Math.max(1200,limit||4000));
}
function airSavedInitialMaterials(readableOnly=true){
  const names=new Set((aiReportExtracted&&aiReportExtracted.sourceFileNames||[]).map(String));
  return (kbEntries||[]).filter(entry=>entry&&entry.sourceType==="project_upload"&&(!readableOnly||entry.content)&&(entry.intake===true||names.has(String(entry.fileName||""))));
}
function airInitialMaterialRows(value){
  const supplied=Array.isArray(value&&value.files)?value.files:Array.isArray(aiReportExtracted&&aiReportExtracted.sourceFiles)?aiReportExtracted.sourceFiles:[];
  const saved=airSavedInitialMaterials(false),byName=new Map(saved.map(entry=>[String(entry.fileName||entry.title||""),entry]));
  const names=(aiReportExtracted&&aiReportExtracted.sourceFileNames||[]).map(fileName=>({fileName})),base=supplied.length?supplied:saved.length?saved:names;
  const rows=base.map(entry=>{
    const name=String(entry.fileName||entry.name||entry.title||"未命名材料"),stored=byName.get(name)||{};
    const {content,...summary}=Object.assign({},stored,entry);
    return {...summary,fileName:name,parsedChars:Number(summary.readCoverage?.returnedCharacters??entry.parsedChars??content?.length??0),
      sizeBytes:Number(entry.sizeBytes||stored.sizeBytes||0),objectStored:entry.objectStored===true||stored.objectStored===true};
  });
  const seen=new Set();return rows.filter(row=>row.fileName&&!seen.has(row.fileName)&&(seen.add(row.fileName),true));
}
function airFormatBytes(bytes){const n=Number(bytes)||0;if(!n)return "大小未记录";if(n<1024)return n+" B";if(n<1024*1024)return (n/1024).toFixed(1)+" KB";return (n/1024/1024).toFixed(1)+" MB";}
function airMaterialResultHtml(message){
  const files=airInitialMaterialRows(message),stored=files.filter(file=>file.objectStored).length;
  const chips=files.map(file=>'<span class="air-saved-file-chip" title="'+escapeHtml(file.fileName)+'">📄 '+escapeHtml(file.fileName)+'</span>').join("");
  const rows=files.map(file=>{const status=file.objectStored?'<b class="air-storage-ok">原件已归档</b>':'<b class="air-storage-legacy">原件未归档'+(file.storageWarning?'':'（旧上传）')+'</b>',hash=file.contentHash?'<small>SHA-256：'+escapeHtml(String(file.contentHash).slice(0,16))+'…</small>':'';return '<div class="air-saved-file-row"><span><b>'+escapeHtml(file.fileName)+'</b><small>'+airFormatBytes(file.sizeBytes)+'｜已解析 '+Number(file.parsedChars||0).toLocaleString("zh-CN")+' 字</small><small>'+escapeHtml(airMaterialReadBrief(file))+'</small></span><span>'+status+hash+(file.storageWarning?'<small>'+escapeHtml(file.storageWarning)+'</small>':'')+'</span></div>';}).join("");
  const pending=files.filter(file=>file.readCoverage?.status!=='complete').length;
  const extraction=message.extractionStatus==="degraded"?'可读内容已保留，项目初判暂未完成，信息卡仍需人工核对。':'已形成待核对的项目信息草稿。';
  const previewNote='AI 初判只查看项目名称、地点、类型等相关摘录，整批摘录最多 3 万字。'+(window.GaibaoSectionDataUI?.applicable?.()?'初判里没出现的指标，请到项目指标清单核对已保存的材料。':'初判里没出现的信息，可先核对下方每份材料的读取范围。');
  return '<div class="air-completed-step air-material-result"><div class="air-completed-step-head"><span><b>已接收 '+files.length+' 份项目材料'+(pending?'，'+pending+' 份读取情况待核对':'')+'</b><small>'+escapeHtml(extraction)+'</small></span></div><div class="air-saved-file-chips">'+chips+'</div><div class="air-material-storage-summary"><span>读取结果随项目草稿保存。</span><span>原件：'+stored+'/'+files.length+' 份已归档。'+(stored<files.length?'可重新选择未归档的原件补存。':'')+'</span></div><details class="air-native-detail"'+(pending?' open':'')+'><summary>查看材料读取和原件存储情况</summary><div class="air-completed-step-detail"><p class="air-card-note">'+escapeHtml(previewNote)+'</p>'+rows+'</div></details></div>';
}
async function airFileToBase64(file){
  const bytes=new Uint8Array(await file.arrayBuffer()),parts=[];for(let offset=0;offset<bytes.length;offset+=32768)parts.push(String.fromCharCode(...bytes.subarray(offset,offset+32768)));return btoa(parts.join(""));
}
async function airStoreProjectOriginal(file){
  if(window.ResearchUI?.active()){
    const data=await ResearchMaterials.store(file);
    return {objectStored:!!data.stored,storageKey:data.object?.storageKey,contentHash:data.object?.contentHash,fileId:data.fileId,fileVersion:data.version,materialRef:data.materialRef,storageWarning:data.error||''};
  }
  if(!currentProjectId)return {objectStored:false,storageWarning:"项目尚未建立，原件未归档"};
  try{
    const response=await fetch("/api/projectworkspace",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"storeProjectOriginal",projectId:currentProjectId,name:file.name,mimeType:file.type||"application/octet-stream",dataBase64:await airFileToBase64(file)})}),data=await response.json();
    if(!response.ok||!data.ok)return {objectStored:false,storageWarning:data.error||"原件对象存储暂不可用"};
    if(!data.stored)return {objectStored:false,storageWarning:data.warning||"当前部署未配置原件对象存储"};
    return {objectStored:true,contentHash:data.object&&data.object.contentHash||"",storageKey:data.object&&data.object.storageKey||"",sizeBytes:Number(data.object&&data.object.sizeBytes||file.size||0),fileId:data.fileId||"",version:data.version||1,deduplicated:!!(data.object&&data.object.deduplicated)};
  }catch(error){return {objectStored:false,storageWarning:"原件归档失败："+error.message};}
}
function airInitialMaterialsPrompt(parsed){
  const perFile=Math.max(1800,Math.floor(28000/Math.max(1,parsed.length)));
  return parsed.map((entry,index)=>"【材料"+(index+1)+"："+(entry.fileName||entry.title||("材料"+(index+1)))+"】\n"+airInitialMaterialExcerpt(entry.content,perFile)).join("\n\n").slice(0,30000);
}
function airMaterialExtractionNeedsRetry(value){
  const v=value||aiReportExtracted||{};
  if(v.__materialExtractionDegraded===true)return true;
  if(!v.__fromMaterials||!(v.sourceFileNames||[]).length)return false;
  const blank=!v.projectName&&!v.location&&!v.calcType&&!v.owner&&v.landArea==null&&v.startYear==null;
  return blank&&aiReportChat.some(message=>/外部AI暂时不可用|本地字段标签.*保守预填/.test(String(message&&message.content||"")));
}
function airNullableExtractedText(value){
  const text=String(value==null?"":value).trim();
  return !text||/^(?:null|undefined|none|未提及|不详)$/i.test(text)?null:text;
}
function airMergeMaterialExtraction(extracted){
  const current=Object.assign({},aiReportExtracted||{}),incoming=extracted||{};
  ["projectName","location","owner","landNature","desc"].forEach(key=>{incoming[key]=airNullableExtractedText(incoming[key]);});
  ["projectName","location","calcType","businessScenario","landArea","landPrice","startYear","owner","landNature","desc"].forEach(key=>{
    if((current[key]==null||current[key]==="")&&incoming[key]!=null&&incoming[key]!=="")current[key]=incoming[key];
  });
  const hasUsableSites=Array.isArray(current.analysisSites)&&current.analysisSites.some(site=>site&&(site.name||site.address));
  if(!hasUsableSites&&Array.isArray(incoming.analysisSites)&&incoming.analysisSites.length)current.analysisSites=incoming.analysisSites;
  current.__manual=false;current.__fromMaterials=true;current.__materialExtractionDegraded=false;current.__materialRetryAt=Date.now();
  current.analysisSites=airAnalysisSites(current);return current;
}
async function airRetrySavedMaterialExtraction(){
  if(aiReportBusy)return;
  const parsed=airSavedInitialMaterials();
  if(!parsed.length){alert("没有找到已保存的可读文字，请核对原件或重新选择可搜索的文件。");return;}
  if(document.getElementById("air_name"))airCaptureInfoCard();
  aiReportExtracted.__materialRetryAt=Date.now();airSaveState();
  const loading=airPushLoading("正在用已恢复的公网DeepSeek重新提取 "+parsed.length+" 份已保存材料…");airSetBusy(true);
  try{
    const response=await airResearchRequest({method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"extract",text:airInitialMaterialsPrompt(parsed),materialMode:true})},'file'),data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||"重新提取失败");
    if(data.degraded){aiReportExtracted.__materialExtractionDegraded=true;throw new Error(data.degradedReason||"公网DeepSeek未形成有效抽取结果，已保留当前材料和填写内容");}
    aiReportExtracted=airMergeMaterialExtraction(data.data);
    const oldWarning=aiReportChat.find(message=>message.kind==="text"&&/外部AI暂时不可用|本地字段标签.*保守预填/.test(String(message.content||"")));
    if(oldWarning)Object.assign(oldWarning,{kind:"materialResult",content:"",files:airInitialMaterialRows(),extractionStatus:"extracted"});
    const materialResult=aiReportChat.find(message=>message.kind==="materialResult");if(materialResult)materialResult.extractionStatus="extracted";
    aiReportChat=aiReportChat.filter(message=>!/^重新AI提取暂未完成：/.test(String(message&&message.content||"")));
    airResolve(loading,{kind:"text",content:"✓ 已重新提取并自动回填信息卡；原材料没有重复上传，已有人工填写内容也不会被覆盖。"});
    saveDraft();airSaveState();renderAiReportMsgs();
  }catch(error){airResolve(loading,{kind:"text",content:"重新AI提取暂未完成："+error.message+"。材料和当前填写内容均已保留，可稍后点击信息卡顶部按钮重试。"});airSaveState();}
  finally{airSetBusy(false);}
}
async function airPrepareInitialProjectFiles(files){
  files=Array.from(files||[]);if(!files.length||aiReportBusy)return;
  const researchFile=window.ResearchUI?.active()?ResearchUI.capture('file'):null;
  if(files.length>12){alert("一次最多上传12份材料；如材料更多，请先上传最能确定项目名称、地点和类型的文件。");return;}
  const totalBytes=files.reduce((sum,file)=>sum+(Number(file.size)||0),0);
  if(totalBytes>50*1024*1024){alert("本批材料超过50MB，请分批上传，优先选择项目基本情况、资产清单和地址表。");return;}
  if(!currentProjectId&&!window.ResearchUI?.active()){currentProjectId=genProjectId();rememberActiveProjectId(currentProjectId);}
  if(!project.name)project.name="AI可研待确认项目";
  const captured=airCaptureRestoreContext(),user=typeof getUser==='function'?getUser():null;
  const context={accepts:()=>captured.accepts()&&user===(typeof getUser==='function'?getUser():null)};
  const loading=airPushLoading("正在本地解析 "+files.length+" 份材料，并提取项目名称、点位和类型候选…");airSetBusy(true);
  try{
    if(typeof cloudSaveNow==="function"&&getToken())await cloudSaveNow();
    const parsed=[];
    for(const file of files){
      airRequireMaterialContext(context);
      const entry=await airParseProjectMaterial(file);
      airRequireMaterialContext(context);
      const storage=await airStoreProjectOriginal(file).catch(error=>({objectStored:false,storageWarning:"原件归档失败："+error.message}));
      airRequireMaterialContext(context);
      parsed.push({...entry,...storage,fileName:file.name,sizeBytes:Number(file.size)||0,
        mimeType:file.type||"application/octet-stream",parsedChars:entry.content.length});
    }
    if(researchFile)await ResearchUI.guard(researchFile);
    airRequireMaterialContext(context);
    const readable=parsed.filter(entry=>entry.content);
    parsed.forEach(entry=>{if(!kbEntries.some(x=>x.sourceType==="project_upload"&&x.fileName===entry.fileName&&x.content===entry.content))kbEntries.push({title:String(entry.fileName).replace(/\.[^.]+$/,"")||"项目材料",content:entry.content,fileName:entry.fileName,sourceType:"project_upload",ruleIds:[],intake:true,uploadedAt:Date.now()});});
    parsed.forEach(entry=>{const saved=kbEntries.find(x=>x.sourceType==="project_upload"&&x.fileName===entry.fileName&&x.content===entry.content);if(saved)Object.assign(saved,entry);});
    saveDraft();
    let data;
    try{
      if(!readable.length)data={ok:true,degraded:true,data:{}};
      else{
        const response=await airResearchRequest({method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),
          body:JSON.stringify({action:"extract",text:airInitialMaterialsPrompt(readable),materialMode:true})},'file');
        data=await response.json();if(!response.ok||!data.ok){const failure=new Error(data.error||"材料信息抽取失败");failure.authFailure=response.status===401||response.status===403;throw failure;}
      }
    }
    catch(error){if(error&&(error.authFailure||error.researchStale))throw error;data={ok:true,degraded:true,degradedReason:"AI接口暂不可用",data:{projectName:"",location:"",analysisSites:null,calcType:null,businessScenario:null,landArea:null,landPrice:null,startYear:null,owner:"",landNature:"",desc:""}};}
    airRequireMaterialContext(context);
    const extracted=data.data||{},sourceFiles=parsed.map(({content,...entry})=>entry);
    aiReportExtracted=Object.assign({projectName:"",location:"",calcType:null,businessScenario:null,landArea:null,landPrice:null,startYear:null,owner:"",landNature:"",desc:""},extracted,{__manual:false,__fromMaterials:true,__materialExtractionDegraded:!!data.degraded,__materialRetryAt:data.degraded?Date.now():0,sourceFileNames:parsed.map(x=>x.fileName),sourceFiles});
    aiReportExtracted.analysisSites=airAnalysisSites(aiReportExtracted);
    if(aiReportExtracted.calcType&&!aiReportChat.some(m=>m.kind==="typeTag")){
      const option=AI_CATEGORY_OPTIONS.find(x=>x.key===aiReportExtracted.calcType);if(option)aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"typeTag",content:option.label,calcType:option.key});
    }
    aiReportChat=aiReportChat.filter(m=>m.kind!=="infoCard");
    airResolve(loading,{kind:"materialResult",content:"",files:sourceFiles,extractionStatus:data.degraded?"degraded":"extracted"});
    aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"infoCard",content:""});
    saveDraft();airSaveState();renderAiReportMsgs();
  }catch(error){if(context.accepts())airResolve(loading,{kind:"text",content:"本批材料处理未完成："+error.message+"。你可以核对材料，或直接选择测算类型手动填写。"});}
  finally{if(context.accepts())airSetBusy(false);}
}
function airOpenMaterialUpload(button){
  aiReportMaterialTarget={context:airCaptureMaterialContext(),ruleIds:String(button.dataset.ruleId||"").split(",").filter(Boolean),chapter:button.dataset.chapter||"",section:button.dataset.section||"",cn:button.dataset.cn||"",si:button.dataset.si===""||button.dataset.si==null?null:+button.dataset.si};
  const input=document.getElementById("airMaterialFile")||document.getElementById("airDocMaterialFile");
  if(input){input.value="";input.click();}
}
async function airHandleMaterialFiles(files){
  const target=aiReportMaterialTarget;if(!target||!files||!files.length)return;
  const context=target.context||airCaptureMaterialContext();if(!context.accepts())return;
  const loading=airPushLoading("正在本地解析材料并关联到“"+(target.section||target.chapter||"所选逻辑项")+"”…");
  let stored=false;
  try{
    await airGuardMaterialWrite(context);
    const entries=[];
    for(const file of files){
      const read=await airParseProjectMaterial(file),title=String(file.name||"项目补充材料").replace(/\.[^.]+$/,"");
      airRequireMaterialContext(context);
      entries.push({...read,title,fileName:file.name,sourceType:"project_upload",ruleIds:read.content?[...(target.ruleIds||[])]:[],chapter:target.chapter,section:target.section,uploadedAt:Date.now()});
    }
    await airGuardMaterialWrite(context);
    kbEntries.push(...entries);stored=true;
    if(await saveDraft()===false)throw new Error('材料仍在当前页面，但保存尚未成功，请重新保存。');
    airRequireMaterialContext(context);
    const inv=await airPrepareMaterialInventory(context.type,context),card=aiReportChat.find(m=>m.kind==="materialCheck");
    if(card)card.inventory=inv;
    airResolve(loading,{kind:"text",content:"已登记 "+entries.length+" 份材料，其中 "+entries.filter(entry=>entry.content).length+" 份有可读内容并已关联到“"+(target.section||target.chapter||"所选逻辑项")+"”。"+airMaterialReadGaps(entries)+" 原报告正文已保留。请在指标清单中核对实际数据、单位和出处。"});
    window.GaibaoSectionDataWorkflow?.notify('materials','updated','新材料已保存，字段值待核对；原正文保留。');
    renderAiReportMsgs();airApplyDocMaterialStatuses();await airSaveState();
  }catch(error){if(context.accepts())airResolve(loading,{kind:"text",content:(stored?"材料已接收，后续核对未完成：":"材料补充失败：")+error.message});}
}

/* 批量材料先解析、再由用户确认每份文件对应哪些逻辑项。未经确认不写入资料库，
   避免把一份材料误判成当前项目类型的全部逻辑项均已具备。 */
async function airPrepareBatchMaterialFiles(files){
  if(!files||!files.length)return;
  const context=aiReportMaterialTarget?.context||airCaptureMaterialContext(),type=context.type,sequence=++aiReportBatchParseSeq;
  if(!context.accepts())return;
  const loading=airPushLoading("正在本地解析 "+files.length+" 份材料，并智能建议对应小节…");
  try{
    await airGuardMaterialWrite(context);
    await ReportLogicCore.load(type);airRequireMaterialContext(context);
    const entries=[];
    for(const file of files){
      const read=await airParseProjectMaterial(file);
      airRequireMaterialContext(context);if(sequence!==aiReportBatchParseSeq)return;
      entries.push({...read,fileName:file.name,title:String(file.name||"项目补充材料").replace(/\.[^.]+$/,""),
        suggestions:read.content?ReportLogicCore.suggestMaterialRuleLinks(type,file.name,read.content,8,{businessScenario:airBusinessScenario()}):[]});
    }
    if(sequence!==aiReportBatchParseSeq)return;
    aiReportBatchFiles=entries;
    airResolve(loading,{kind:"text",content:"已读取 "+entries.length+" 份材料。"+airMaterialReadGaps(entries)+" 请在弹窗中核对有可读内容的文件所对应的小节。"});
    airShowBatchMaterialModal(type,{context,sequence,files:entries});
  }catch(error){if(context.accepts()&&sequence===aiReportBatchParseSeq)airResolve(loading,{kind:"text",content:"批量材料解析失败："+error.message});}
}
function airShowBatchMaterialModal(type,batch){
  if(!batch?.context.accepts())return;
  document.getElementById("airBatchMaterialModal")?.remove();
  const rules=structuredClone((ReportLogicCore.current(type)?.data?.rules)||[]),ruleById=Object.fromEntries(rules.map(rule=>[rule.id,rule]));
  const frozenFiles=structuredClone(batch.files);
  const rows=frozenFiles.map((entry,index)=>{
    const suggestedIds=new Set((entry.suggestions||[]).map(x=>x.ruleId)),ordered=[...(entry.suggestions||[]).map(x=>ruleById[x.ruleId]).filter(Boolean),...rules.filter(x=>!suggestedIds.has(x.id))];
    const options=['<option value="">仅存入项目资料，不标记具体小节</option>'].concat(ordered.map((rule,pos)=>'<option value="'+escapeHtml(rule.id)+'" '+(pos===0&&suggestedIds.has(rule.id)?'selected':'')+'>'+escapeHtml((suggestedIds.has(rule.id)?'★ 建议｜':'')+'第'+rule.sourceNo+'项｜'+rule.chapter+'｜'+(rule.displayTitle||rule.section))+'</option>')).join("");
    return '<div class="air-batch-file"><div><b>'+escapeHtml(entry.fileName)+'</b><span>已提取 '+entry.content.length.toLocaleString("zh-CN")+' 字｜'+escapeHtml(airMaterialReadBrief(entry))+'</span></div><label>关联逻辑项（可按 Ctrl/Shift 多选）</label><select class="air-batch-rule-select" data-index="'+index+'" multiple size="5"'+(!entry.content?' disabled':'')+'>'+options+'</select></div>';
  }).join("");
  const modal=document.createElement("div");modal.id="airBatchMaterialModal";modal.className="air-modal-overlay";
  modal.innerHTML='<div class="air-modal-card air-batch-modal"><div class="air-modal-head"><div><b>批量上传材料 · 确认小节映射</b><span>这里只关联材料用途；字段识别后仍需核对单位、日期和出处，上传不会直接打勾或改写正文。</span></div><button type="button" class="air-modal-close" aria-label="关闭">×</button></div><div class="air-batch-list">'+rows+'</div><div class="air-modal-actions"><button type="button" class="btn ghost air-modal-close">取消</button><button type="button" class="btn" id="airCommitBatchMaterials">确认映射并入库</button></div></div>';
  modal._airBatch={...batch,type,files:frozenFiles,rules,busy:false,committed:false};
  document.body.appendChild(modal);
  modal.querySelectorAll(".air-modal-close").forEach(button=>button.onclick=()=>modal.remove());
  document.getElementById("airCommitBatchMaterials").onclick=()=>airCommitBatchMaterials(type);
}
async function airCommitBatchMaterials(type){
  const modal=document.getElementById("airBatchMaterialModal");if(!modal)return;
  const batch=modal._airBatch;if(!batch||batch.type!==type||batch.busy||batch.committed)return;
  batch.busy=true;const button=modal.querySelector('#airCommitBatchMaterials');if(button)button.disabled=true;
  try{
    await airGuardMaterialWrite(batch.context);
    if(batch.sequence!==aiReportBatchParseSeq||document.getElementById('airBatchMaterialModal')!==modal)throw new Error('待确认的材料批次已变化，请重新打开当前批次。');
    const ruleById=Object.fromEntries(batch.rules.map(rule=>[rule.id,rule])),entries=[];let linked=0;
    modal.querySelectorAll(".air-batch-rule-select").forEach(select=>{
      const entry=batch.files[+select.dataset.index];if(!entry)throw new Error('材料映射已失效，请重新选择文件。');
      const ruleIds=entry.content?[...select.selectedOptions].map(x=>x.value).filter(Boolean):[];
      if(ruleIds.some(id=>!ruleById[id]))throw new Error('关联小节已失效，请重新确认。');
      const first=ruleById[ruleIds[0]];
      entries.push({title:entry.title,content:entry.content,fileName:entry.fileName,readCoverage:entry.readCoverage,readError:entry.readError,sourceType:"project_upload",ruleIds,
        chapter:first?.chapter||"",section:first?.section||"",uploadedAt:Date.now()});linked+=ruleIds.length;
    });
    if(entries.length!==batch.files.length)throw new Error('材料映射未完整读取，请重新打开。');
    airRequireMaterialContext(batch.context);kbEntries.push(...entries);batch.committed=true;
    modal.remove();if(batch.sequence===aiReportBatchParseSeq)aiReportBatchFiles=[];
    if(await saveDraft()===false)throw new Error('材料仍在当前页面，但保存尚未成功，请重新保存。');
    airRequireMaterialContext(batch.context);
    const inventory=await airPrepareMaterialInventory(type,batch.context),card=aiReportChat.find(m=>m.kind==="materialCheck");if(card)card.inventory=inventory;
    airPush({role:"assistant",kind:"text",content:"✓ 批量材料已保存：共 "+entries.length+" 份文件，确认关联 "+linked+" 个逻辑项。台账按统一标准重新核对；关联用途不等于字段已确认。原正文已保留，请核对后手动生成需要修改小节的候选稿。"});
    window.GaibaoSectionDataWorkflow?.notify('materials','updated','批量材料已保存，字段值待核对；原正文保留。');
    airApplyDocMaterialStatuses();await airSaveState();
  }catch(error){
    if(batch.context.accepts())airPush({role:"assistant",kind:"text",content:(batch.committed?'材料已接收，后续核对未完成：':'材料未入库：')+error.message});
    else{modal.remove();alert(error.message);}
  }finally{batch.busy=false;if(button&&!batch.committed)button.disabled=false;}
}

function airAdminLogicHeaders(adminPass){return Object.assign({"Content-Type":"application/json"},authHeaders(),adminPass?{"x-admin-pass":adminPass}:{});}
async function airCheckAdminLogicCapability(){
  if(aiReportCanEnhanceLogic)return;
  try{
    const response=await fetch("/api/reportlogic",{method:"POST",headers:airAdminLogicHeaders(),body:JSON.stringify({action:"adminCapability"})}),data=await response.json();
    if(data.ok&&data.isAdmin){aiReportCanEnhanceLogic=true;renderAiReportMsgs();airApplyDocMaterialStatuses();}
  }catch(_){/* 普通用户或离线时不显示管理员入口，不影响可研生成 */}
}
function airEnhancementCandidate(base){return {requiredSources:"",sourceKinds:[...(base.sourceKinds||[])],writingLogic:"",outputForm:base.outputForm||"",missingPolicy:base.missingPolicy||"资料缺失时标注待补，不得虚构",changeReason:""};}
function airSectionRevisionContext(info){
  const snapshots=(projectWorkflow&&Array.isArray(projectWorkflow.reportVersions)?projectWorkflow.reportVersions:[]).map(version=>{
    const chapter=(version.chapters||[]).find(item=>String(item.cn)===String(info.chapter.cn));
    const section=chapter&&(chapter.sections||[]).find((item,index)=>index===info.si||item.t===info.section.t);
    if(!section)return null;
    const content=section.editedHtml?(typeof blocksToSource==="function"?blocksToSource(section.editedHtml):section.editedHtml):(section.content||"");
    return content?{version:version.version,reason:version.reason||"报告版本",content}:null;
  }).filter(Boolean);
  const current=info.section.editedHtml?(typeof blocksToSource==="function"?blocksToSource(info.section.editedHtml):info.section.editedHtml):(info.section.content||"");
  const unique=[];snapshots.concat(current?[{version:"当前",reason:"当前成稿",content:current}]:[]).forEach(item=>{if(item.content&&!unique.some(x=>x.content===item.content))unique.push(item);});
  return {chapter:info.chapter.name,section:info.section.t,versions:unique,first:unique[0]?.content||current,current:current||unique[unique.length-1]?.content||""};
}
function airOpenSectionLogicEnhancement(cn,si){
  const info=airFindChapterSection(cn,si);if(!info)return alert("未找到该小节，请刷新后重试");
  const st=airSectionMaterialState(info.chapter,info.section),base=st.rules[0];if(!base)return alert("本节尚未匹配已发布的生成规则");
  aiReportLogicEnhanceState={type:calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",base,candidate:airEnhancementCandidate(base),history:[],busy:false,sectionContext:airSectionRevisionContext({chapter:info.chapter,section:info.section,si})};airRenderLogicEnhancementModal();
}
function airOpenLogicEnhancement(ruleId){
  const type=calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent",base=(ReportLogicCore.current(type)?.data?.rules||[]).find(rule=>rule.id===ruleId);if(!base)return alert("未找到该逻辑项，请刷新后重试");
  aiReportLogicEnhanceState={type,base,candidate:airEnhancementCandidate(base),history:[],busy:false};airRenderLogicEnhancementModal();
}
function airRenderLogicEnhancementModal(){
  const state=aiReportLogicEnhanceState;if(!state)return;document.getElementById("airLogicEnhanceModal")?.remove();const base=state.base,c=state.candidate;
  const modal=document.createElement("div");modal.id="airLogicEnhanceModal";modal.className="air-modal-overlay";
  const sc=state.sectionContext,revisionBlock=sc?'<details open><summary>本节成稿演进（'+sc.versions.length+'个有效版本）</summary><div class="air-enhance-base"><b>第一版</b><p>'+escapeHtml((sc.first||"尚无第一版正文").slice(0,1800))+'</p><b>当前定稿</b><p>'+escapeHtml((sc.current||"尚无当前正文").slice(0,1800))+'</p></div></details>':'';
  modal.innerHTML='<div class="air-modal-card air-enhance-modal"><div class="air-modal-head"><div><b>管理员审定本节增强 · 第'+base.sourceNo+'项</b><span>'+escapeHtml(base.chapter+'｜'+(base.displayTitle||base.section))+'</span></div><button type="button" class="air-modal-close">×</button></div>'
    +'<div class="air-enhance-guard">本次操作会保留原规则ID，在新版本中合并替换该规则；不会新增“逻辑＋子逻辑”。历史版本仍可追溯。</div>'
    +revisionBlock
    +'<details open><summary>查看现行基础逻辑</summary><div class="air-enhance-base"><b>现有所需材料</b><p>'+escapeHtml(base.requiredSources||"未指定")+'</p><b>现有写作逻辑</b><p>'+escapeHtml(base.writingLogic||"未指定")+'</p></div></details>'
    +'<div class="air-enhance-grid"><label>新增/细化的数据与材料来源<textarea id="airEnhanceSources" rows="4" placeholder="只写需要追加的内容，不必重复原规则">'+escapeHtml(c.requiredSources)+'</textarea></label><label>新增/细化的生成逻辑<textarea id="airEnhanceWriting" rows="4" placeholder="说明怎样核验、引用、分析和输出">'+escapeHtml(c.writingLogic)+'</textarea></label><label>来源渠道（逗号分隔）<input id="airEnhanceKinds" value="'+escapeHtml((c.sourceKinds||[]).join(","))+'"></label><label>输出形式<input id="airEnhanceOutput" value="'+escapeHtml(c.outputForm||"")+'"></label><label class="wide">缺失材料时的处理<input id="airEnhanceMissing" value="'+escapeHtml(c.missingPolicy||"")+'"></label><label class="wide">本次增强原因<input id="airEnhanceReason" value="'+escapeHtml(c.changeReason||"")+'" placeholder="例如：细化规划批复来源和指标勾稽方式"></label></div>'
    +'<div class="air-enhance-chat">'+(state.history.length?state.history.map(x=>'<div><b>'+escapeHtml(x.role==='user'?'管理员':'AI建议')+'：</b>'+escapeHtml(x.content)+'</div>').join(""):'<div class="muted">AI会比较本节第一版与当前成稿，提炼新增的材料要求、论证方法和输出方式；候选仍可人工增减，确认后才发布。</div>')+'</div>'
    +'<textarea id="airEnhanceInstruction" rows="2" placeholder="可补充你的判断；留空则由AI自动比较第一版与当前成稿并汇总增强经验"></textarea>'
    +'<div class="air-modal-actions"><button type="button" class="btn ghost air-modal-close">取消</button><button type="button" class="btn ghost" id="airAskEnhancement" '+(state.busy?'disabled':'')+'>AI汇总本节定稿经验</button><button type="button" class="btn" id="airPublishEnhancement" '+(state.busy?'disabled':'')+'>管理员审定并合并发布</button></div></div>';
  document.body.appendChild(modal);modal.querySelectorAll(".air-modal-close").forEach(button=>button.onclick=()=>{modal.remove();aiReportLogicEnhanceState=null;});
  document.getElementById("airAskEnhancement").onclick=airAskLogicEnhancement;document.getElementById("airPublishEnhancement").onclick=airPublishLogicEnhancement;
}
function airReadEnhancementFields(){
  const s=id=>document.getElementById(id);return {requiredSources:s("airEnhanceSources")?.value.trim()||"",writingLogic:s("airEnhanceWriting")?.value.trim()||"",
    sourceKinds:(s("airEnhanceKinds")?.value||"").split(/[,，]/).map(x=>x.trim()).filter(Boolean),outputForm:s("airEnhanceOutput")?.value.trim()||"",missingPolicy:s("airEnhanceMissing")?.value.trim()||"",changeReason:s("airEnhanceReason")?.value.trim()||""};
}
function airParseEnhancementJson(text){const cleaned=String(text||"").replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,""),start=cleaned.indexOf("{"),end=cleaned.lastIndexOf("}");if(start<0||end<start)throw new Error("AI未返回可识别的JSON候选");return JSON.parse(cleaned.slice(start,end+1));}
async function airAskLogicEnhancement(){
  const state=aiReportLogicEnhanceState;if(!state||state.busy)return;const instruction=(document.getElementById("airEnhanceInstruction")?.value||"").trim()||(state.sectionContext?"请比较第一版与当前成稿，自动提炼本节可复用的增量材料要求、生成方法和输出结构。":"请在保留原规则的前提下，细化材料来源、核验方法和生成逻辑。");
  state.candidate=airReadEnhancementFields();state.history.push({role:"user",content:instruction});state.busy=true;airRenderLogicEnhancementModal();
  try{
    const answer=await callGen("你是保障房可研逐小节规则工程师。只输出JSON对象，字段为requiredSources、sourceKinds数组、writingLogic、outputForm、missingPolicy、changeReason。请把原规则与定稿经验合并为一条完整、可复用的替换规则；不得生成子规则，不得把某个项目的专属数值写成通用规则。材料来源要细到文件名、数据字段、统计期、版本和核验方法。","原规则：\n"+JSON.stringify(state.base)+"\n\n本节成稿演进：\n"+JSON.stringify(state.sectionContext||{})+"\n\n当前候选：\n"+JSON.stringify(state.candidate)+"\n\n管理员要求：\n"+instruction);
    const next=airParseEnhancementJson(answer);state.candidate=Object.assign({},state.candidate,next,{sourceKinds:Array.isArray(next.sourceKinds)?next.sourceKinds:state.candidate.sourceKinds});state.history.push({role:"assistant",content:"已形成一版增强候选，可继续修改或确认发布。"});
  }catch(error){state.history.push({role:"assistant",content:"本轮完善失败："+error.message});}finally{state.busy=false;airRenderLogicEnhancementModal();}
}
async function airPublishLogicEnhancement(){
  const state=aiReportLogicEnhanceState;if(!state||state.busy)return;const enhancement=airReadEnhancementFields();if(!enhancement.requiredSources&&!enhancement.writingLogic)return alert("至少补充一项材料来源或写作逻辑");
  const adminPass=prompt("请输入后台管理员密码以发布增强版本（密码只用于本次请求）：");if(adminPass===null)return;
  state.candidate=enhancement;state.busy=true;airRenderLogicEnhancementModal();
  try{
    const evalResponse=await fetch("/api/reportlogic",{method:"POST",headers:airAdminLogicHeaders(""),body:JSON.stringify({action:"evaluateRuleRevision",projectType:state.type,baseRuleId:state.base.id,businessScenario:airBusinessScenario(),revision:enhancement})}),evalData=await evalResponse.json();if(!evalResponse.ok||!evalData.ok)throw new Error(evalData.error||"自动评测失败");const evaluation=evalData.evaluation;if(!evaluation.recommended)throw new Error("自动评测未通过（现行 "+evaluation.oldScore+" 分，候选 "+evaluation.candidateScore+" 分）："+[...(evaluation.blockers||[]),...(evaluation.warnings||[])].join("；"));
    const response=await fetch("/api/reportlogic",{method:"POST",headers:airAdminLogicHeaders(adminPass),body:JSON.stringify({action:"mergeRuleRevision",projectType:state.type,baseRuleId:state.base.id,businessScenario:airBusinessScenario(),revision:enhancement})}),data=await response.json();
    if(!data.ok)throw new Error(data.error||"发布失败");
    document.getElementById("airLogicEnhanceModal")?.remove();aiReportLogicEnhanceState=null;await ReportLogicCore.load(state.type,true);await airCheckWholeReportMaterials();
    airPush({role:"assistant",kind:"text",content:"✓ 自动评测通过（"+evaluation.oldScore+"→"+evaluation.candidateScore+"），已在第"+state.base.sourceNo+"项原规则上合并定稿经验，未新增子规则；现已发布为生成逻辑 v"+data.set.version+"。下一次生成或补写相关小节时会自动采用新逻辑。"});
  }catch(error){state.busy=false;airRenderLogicEnhancementModal();alert("增强规则发布失败："+error.message);}
}
function airWantsFullMaterialTable(text){return /(?:全报告|全部|完整|\d+项).*(?:材料|资料).*(?:表|清单)|(?:材料|资料).*(?:全报告|全部|完整|\d+项).*(?:表|清单)/.test(String(text||""));}
async function airFullMaterialTableMarkdown(){
  const context=airCaptureMaterialContext(),inv=await airPrepareMaterialInventory(context.type,context),labels={knowledge_base:"需知识库检索",web_search:"需网上检索",provider:"需数据接口取得",calculation_engine:"需测算引擎取得",manual_upload:"需人工上传",derived_section:"需引用其他章节",system_rule:"系统规则自动填入",unclassified:"需确认来源"},cell=value=>String(value??"").replace(/\|/g,"｜").replace(/\r?\n/g,"；");
  const status=item=>({condition_pending:"待确认是否适用",not_applicable:"已确认不适用",unknown:"暂未读到，不能判断",candidate:"有候选，待确认",pending:"有候选，待确认",conflict:"存在冲突，待核对",partial:"部分具备，仍需补充"}[item.status]||(item.ready?"已确认找到":"待补充/待检索"));
  const rows=inv.items.map((item,index)=>"|"+[cell(item.code||item.sourceNo||index+1),cell(item.chapter),cell(item.title),cell(item.requiredSources),((item.sourceKinds||[]).length?item.sourceKinds:["unclassified"]).map(x=>labels[x]||x).join("、"),status(item),item.blocking?"是":"否"].join("|")+"|").join("\n");
  return (inv.fieldCount?"已按固定取数标准 "+inv.version+"列出 "+inv.fieldCount+" 个不同指标，共 "+inv.total+" 条小节使用关系（同一指标可供多个小节使用，不省略）":"已按当前发布的逐小节逻辑 v"+inv.version+"列出全报告 "+inv.total+" 项材料台账（不省略）")+"：\n\n|编号|章节|指标/逻辑项|具体材料/数据|所需动作|当前状态|重要阻断|\n|---|---|---|---|---|---|---|\n"+rows+"\n\n说明：‘需检索’只表示获取路径，不代表一定能找到。上传材料、关联小节和联网候选均不等于指标已经确认；固定指标须核对数值、单位、日期、出处和适用条件。";
}

/* ================= 阶段⑥ 交付：全部复用现成的导出/审查/存档逻辑 ================= */
function airDeliverHtml(){
  const coverage=airReportGenerationStatus(),complete=coverage.complete,partial=coverage.partialUpdate,lengthGap=coverage.bodyComplete&&coverage.lengthPending,logicRevision=!!window.ProjectWorkflow?.logicRevisionInProgress?.(chapters);
  const title=partial?'本轮更新尚未完成':lengthGap?'正文已保存，还没达到确认篇幅':logicRevision?'报告逻辑正在同步':complete?'下一步想做什么？':'下一步怎么处理当前工作稿？';
  const copy=partial?'旧正文仍在，不等于整篇新版已经完成；'+Number(partial.unresolved||0)+' 节仍待处理。可以下载当前阶段 Word，也可以打开报告，在“候选问题清单”中处理剩余小节。':lengthGap?escapeHtml(airLengthDeliveryCopy(coverage.lengthDelivery)):logicRevision?'这是逻辑调整流程，不是整篇报告重新生成。请在右侧点击“生成受影响候选稿”，生成后逐项或批量接受；未受影响正文不会重写。':complete?'你可以先复核签发，也可以继续在下方和我对话。我能预演参数变化、判断受影响章节，或者生成某一小节的候选修改稿；正式内容不会未经确认就被覆盖。':'当前工作稿已完成 '+coverage.generated+'/'+coverage.total+' 节。可以继续生成剩余 '+coverage.remaining+' 节，也可先下载当前阶段 Word 或查看上一完整版本；不会强制重新生成已完成内容。';
  const actions=partial
    ?'<button type="button" class="btn air-resume-inline-btn">查看报告并处理剩余候选</button><button class="btn ghost air-act air-act-btn" data-act="exportWord">📄 下载当前阶段 Word</button>'+(airCompletedVersionForProgress(aiReportProgressMsg)?'<button type="button" class="btn ghost air-open-completed-version">📄 查看上一完整版本</button>':'')
    :lengthGap
    ?'<button type="button" class="btn air-resume-inline-btn">查看篇幅与薄弱小节</button><button class="btn ghost air-act air-act-btn" data-act="exportWord">📄 下载当前阶段 Word</button>'
    :logicRevision
    ?'<button class="btn ghost air-act air-act-btn" data-act="exportWord">📄 下载当前阶段 Word</button>'+(airCompletedVersionForProgress(aiReportProgressMsg)?'<button type="button" class="btn ghost air-open-completed-version">📄 查看上一完整版本</button>':'')
    :complete
    ?'<button class="btn ghost air-act air-act-btn" data-act="exportWord">📄 导出可研报告（Word）</button><button class="btn ghost air-act air-act-btn" data-act="exportExcel">📊 导出测算表（Excel）</button><button class="btn ghost air-act air-act-btn" data-act="exportCalcWord">📋 导出测算说明书（Word）</button><button class="btn air-act air-act-btn air-review-primary" data-act="review">🔍 进入复核与签发 →</button><button class="btn ghost air-act air-act-btn" data-act="saveCase">📁 存入历史项目案例库</button>'
    :'<button type="button" class="btn air-resume-inline-btn">▶ 继续生成剩余 '+coverage.remaining+' 节</button><button class="btn ghost air-act air-act-btn" data-act="exportWord">📄 下载当前阶段 Word</button>'+(airCompletedVersionForProgress(aiReportProgressMsg)?'<button type="button" class="btn ghost air-open-completed-version">📄 查看上一完整版本</button>':'');
  return '<div class="air-card air-deliver-card">'
    +'<div class="air-deliver-guide"><div class="air-deliver-title">'+title+'</div>'
    +'<div class="air-deliver-copy">'+copy+'</div>'
    +'<div class="air-deliver-prompts"><button type="button" class="air-prompt" data-prompt="把租金调整为42元，看看影响">把租金调整为42元，看看影响</button>'
    +'<button type="button" class="air-prompt" data-prompt="你觉得这个项目整体怎么样？请做一次综合诊断">评价这个项目</button>'
    +'<button type="button" class="air-prompt" data-prompt="这个项目还有哪些地方可以提升？请按优先级给建议">寻找提升点</button>'
    +'<button type="button" class="air-prompt" data-prompt="哪些章节会受当前参数影响？">查看参数影响章节</button>'
    +'<button type="button" class="air-prompt" data-prompt="项目背景这一节应该按什么逻辑写？需要什么输出形式？">查看小节生成逻辑</button>'
    +'<button type="button" class="air-prompt" data-prompt="项目背景这一节目前还缺哪些材料？请区分可自动检索和必须人工上传的内容">检查小节材料缺口</button>'
    +'<button type="button" class="air-prompt" data-prompt="帮我修改项目建设必要性这一节，先给候选稿">修改某一章节文字</button></div></div>'
    +'<div class="air-deliver-actions">'+actions+'</div><div class="air-deliver-tip">'+(partial?'当前阶段下载保留；部分更新不被认作整篇新版完成。':complete?'也可以直接在对话框发送“复核”，我会自动带你进入。':'未完成稿不会被标记为最终版本，也不会覆盖上一完整版本。')+'</div></div>';
}
async function airDeliverAction(act){
  if(act==="exportWord") return exportWord();
  if(act==="exportExcel") return exportCalcExcel();
  if(act==="exportCalcWord") return exportCalcWord();
  if(act==="review"){ appMode="report"; currentStep=5; renderTOC(); renderSheet(); return; }
  if(act==="saveCase"){
    try{
      const r = await fetch("/api/calccases", {method:"POST",
        headers: Object.assign({"Content-Type":"application/json"}, authHeaders()),
        body: JSON.stringify({ name: project.name, location: project.location, calc_type: calcType,
          params: calcParams, summary: (calcResult&&calcResult.summary)||{} })});
      const d = await r.json();
      alert(d.ok? (d.message||"已提交，等待管理员确认") : (d.error||"提交失败"));
    }catch(e){ alert("网络错误，存入案例库失败"); }
  }
}

/* ================= 消息渲染 ================= */
function airRenderChips(){
  const el = document.getElementById("airChips");
  if(!el) return;
  if(aiReportChat.length){ el.innerHTML = ""; return; }
  el.innerHTML = '<div class="air-intake-upload" id="airInitialUploadDrop"><div><b>先批量上传项目材料，由AI预填信息</b><span>支持 Word（.doc/.docx）、PDF、Excel、CSV、TXT、Markdown；解析后只调用一次信息抽取。项目名称、1—6个地图点位和类型等都要由你在信息卡中复核确认。</span></div><button type="button" class="btn" id="airInitialUploadButton">＋ 选择多份材料</button><input type="file" id="airInitialUploadFile" accept=".txt,.md,.doc,.docx,.pdf,.xlsx,.xls,.csv" multiple hidden></div>'
    +'<div class="air-intake-or"><span>或者</span></div>'
    +'<div class="air-chips"><div class="air-chips-label">直接选测算类型，自己手动填项目信息：</div>'
    + AI_CATEGORY_OPTIONS.map(c=>'<button type="button" class="air-chip-ex air-chip-'+c.key+'" data-type="'+c.key+'">'+c.label+'</button>').join("")
    + '</div>';
  const input=document.getElementById("airInitialUploadFile"),button=document.getElementById("airInitialUploadButton"),drop=document.getElementById("airInitialUploadDrop");
  if(button&&input)button.onclick=()=>{input.value="";input.click();};
  if(input)input.onchange=e=>airPrepareInitialProjectFiles([...e.target.files]);
  if(drop){drop.ondragover=e=>{e.preventDefault();drop.classList.add("drag")};drop.ondragleave=()=>drop.classList.remove("drag");drop.ondrop=e=>{e.preventDefault();drop.classList.remove("drag");airPrepareInitialProjectFiles([...e.dataTransfer.files]);};}
  el.querySelectorAll(".air-chip-ex").forEach(b=>{
    b.onclick = ()=>airPickCategory(b.dataset.type);
  });
}

function airCalcResultHtml(message){
  const content=window.MD?window.MD.renderHtml(message.content||""):escapeHtml(message.content||"").replace(/\n/g,"<br>");
  return '<div class="air-calc-result">'+content
    +'<div style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap;"><button type="button" class="btn ghost air-open-calc-details">📊 进入财务测算详情</button><button type="button" class="btn ghost air-open-calc-experience">📚 财务测算经验库</button></div></div>';
}

/* 点类型标签：只记一条"已选择类型"的彩色标签消息（不是冒充用户说了一句话），
   然后弹出一张空白信息表——项目名称/地点/土地性质等都要用户自己填，不会拿AI猜的假数据往下走。 */
function airPickCategory(calcType){
  if(aiReportBusy||airGenerationFlowLocked()) return;
  const opt = AI_CATEGORY_OPTIONS.find(c=>c.key===calcType);
  if(!opt) return;
  if(!currentProjectId&&!window.ResearchUI?.active()){currentProjectId=genProjectId();rememberActiveProjectId(currentProjectId);project.name="AI可研未命名项目";saveDraft();}
  airPush({role:"assistant", kind:"typeTag", content:opt.label, calcType});
  aiReportExtracted = { projectName:"", location:"", calcType, businessScenario:null, landArea:null, landPrice:null, startYear:null, owner:"", landNature:"", desc:"", __manual:true };
  airPush({role:"assistant", kind:"infoCard"});
  airSaveState();
}

function renderAiReportMsgs(){
  if(window.GaibaoSectionDataUI)document.querySelectorAll('.air-module-bar [data-module="sectionData"],.air-module-bar [data-module="fieldFinance"]').forEach(b=>{b.hidden=!window.GaibaoSectionDataUI.applicable();});
  if(typeof appMode==='undefined'||appMode==='aireport')window.GaibaoSectionDataUI?.mount?.();
  const box = document.getElementById("airMsgs");
  if(!box) return;
  const backButton=document.getElementById("airBackStepBtn");
  const flowLocked=airGenerationFlowLocked(),coverage=airReportGenerationStatus();
  const history=flowLocked?[
    '项目资料：'+(aiReportExtracted?'已保存':'历史记录缺失'),
    '上传材料：'+airInitialMaterialRows().length+'份',
    '位置核对：'+(aiReportSiteLocations.length?aiReportSiteLocations.length+'个点位':'无历史确认记录'),
    '测算参数：'+(calcParams?Object.keys(calcParams).length+'项':'未保存'),
    '参数来源：'+(aiReportSuggested?'可逐项核对':'旧会话未保存'),
    '报告正文：'+coverage.generated+'/'+coverage.total+'节'
  ].map(item=>'<span class="air-complete-pill">'+escapeHtml(item)+'</span>').join(''):'';
  if(backButton)backButton.disabled=flowLocked||!(window.ProjectWorkflow&&ProjectWorkflow.previousAiReportStage(airCurrentStage()));
  box.innerHTML = (flowLocked?'<div class="air-card air-step-done" role="status"><b>🔒 可研生成向导已锁定</b><span>生成路径回顾；下方可展开原资料和来源，上方项目工具各自独立操作，不会重新触发整篇生成。</span><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">'+history+'</div></div>':'')+aiReportChat.map(m=>{
    // 类型标签：彩色小胶囊，不套用普通消息气泡（不带"AI："前缀，不是在冒充一句对话）
    if(m.kind==="typeTag"){
      return '<div class="air-typetag-row"><span class="air-typetag air-typetag-'+m.calcType+'">✓ 已选择测算类型：'+escapeHtml(m.content)+'</span></div>';
    }
    let body;
    if(m.kind==="materialResult") body = airMaterialResultHtml(m);
    else if(m.kind==="infoCard") body = airInfoCardHtml();
    else if(m.kind==="locationCard") body = airLocationCardHtml(m);
    else if(m.kind==="locationResult") body = airLocationResultHtml(m);
    else if(m.kind==="confirmCard") body = airConfirmCardHtml();
    else if(m.kind==="genConfirm") body = airGenConfirmHtml();
    else if(m.kind==="materialCheck") body = airMaterialCheckHtml(m);
    else if(m.kind==="deliver") body = airDeliverHtml();
    else if(m.kind==="genProgress") body = airProgressCardHtml(m);
    else if(airIsIncompleteGenerationMessage(m)) body = airGenerationIncompleteHtml(m);
    else if(m.kind==="calcPreview") body = airCalcPreviewHtml(m);
    else if(m.kind==="calcResult") body = airCalcResultHtml(m);
    else if(m.kind==="loading") body = '<div class="air-loading"><span class="air-dots"><span></span><span></span><span></span></span>'
      +'<span class="air-loading-label">'+escapeHtml(m.content)+'</span></div>';
    else body = (window.MD? window.MD.renderHtml(m.content||"") : escapeHtml(m.content||"").replace(/\n/g,"<br>"));
    const collapsibleText=m.role==="assistant"&&m.kind==="text"&&!airIsIncompleteGenerationMessage(m)&&(String(m.content||"").trim().length>120||/\r?\n/.test(String(m.content||"")));
    if(collapsibleText){
      const detailId="airMsgDetail_"+m.id,firstLine=String(m.content||"").split(/\r?\n/).map(line=>line.trim()).find(Boolean)||"查看本步骤完整结果";
      body='<div class="air-msg-summary">'+escapeHtml(firstLine.length>105?firstLine.slice(0,105)+'…':firstLine)+'</div><div class="air-msg-detail" id="'+detailId+'" hidden>'+body+'</div>';
    }
    const copyBtn = (m.role==="assistant" && (m.kind==="text"||m.kind==="generationIncomplete")) ? '<button class="air-msg-copy" data-copy="'+m.id+'">复制</button>' : "";
    const moduleActions={materialResult:[["materials","查看/补充材料"]],infoCard:[["projectEdit","修改项目信息"]],locationResult:[["map","地图定位"]],confirmCard:[["calculation","查看/调整测算"]],calcResult:[["calculation","查看测算"]],materialCheck:[["sources","查看所需数据来源"],["search","联网搜索"]],genProgress:[["report","查看/修订报告"]],deliver:[["report","查看/修订报告"]]}[m.kind];
    if(flowLocked&&moduleActions)body+='<div class="air-message-actions">'+moduleActions.map(action=>'<button type="button" class="btn ghost air-module-action" data-module="'+action[0]+'">'+action[1]+'</button>').join('')+'</div>';
    const detailBtn = collapsibleText ? '<button class="air-msg-detail-toggle" data-detail-target="airMsgDetail_'+m.id+'">查看详情</button>' : "";
    const retryBtn = m.retry&&!flowLocked ? '<div style="margin-top:8px;"><button class="btn ghost air-msg-retry" data-retry="'+m.id+'" style="padding:4px 12px; font-size:11.5px;">重试</button></div>' : "";
    return '<div class="air-msg '+(m.role==="user"?"user":"assistant")+'" data-air-msg-kind="'+escapeHtml(m.kind||"text")+'">'
      +(m.role==="user"?"<b>你：</b>":"<b>AI：</b>")+copyBtn+detailBtn+body+retryBtn+'</div>';
  }).join("");
  const s = id=>document.getElementById(id);
  box.querySelectorAll('.air-module-action').forEach(button=>button.onclick=()=>airOpenIndependentModule(button.dataset.module).catch(error=>alert('打开项目工具失败：'+error.message)));
  if(s("airConfirmInfo")) s("airConfirmInfo").onclick = aiReportConfirmInfo;
  if(s("airRetryMaterialExtraction"))s("airRetryMaterialExtraction").onclick=()=>airRetrySavedMaterialExtraction();
  if(s("air_ctype"))s("air_ctype").onchange=()=>{const row=s("air_gaibao_scenario_row");if(row)row.style.display=s("air_ctype").value==="gaibao"?"":"none";};
  if(s("airAddSite"))s("airAddSite").onclick=()=>{airCaptureInfoCard();const sites=airAnalysisSites();if(sites.length>=6)return;sites.push({id:'site-'+(Date.now()),name:'',address:'',role:'secondary'});aiReportExtracted.analysisSites=sites;renderAiReportMsgs();};
  document.querySelectorAll('.air-site-remove').forEach(btn=>btn.onclick=()=>{airCaptureInfoCard();const sites=airAnalysisSites(),index=+btn.dataset.siteRemove,removed=sites.splice(index,1)[0];if(removed?.role==='primary'&&sites[0])sites[0].role='primary';aiReportExtracted.analysisSites=sites;renderAiReportMsgs();});
  document.querySelectorAll('input[name="airSitePrimary"]').forEach(radio=>radio.onchange=()=>{document.querySelectorAll('.air-site-role').forEach((label,index)=>{const input=label.querySelector('input');label.lastChild.textContent=' '+(input.checked?'主项目':'设为主项目');});});
  if(s("airConfirmLocation")) s("airConfirmLocation").onclick = airConfirmLocation;
  document.querySelectorAll('.air-card-detail-toggle,.air-msg-detail-toggle').forEach(button=>button.onclick=()=>{const detail=document.getElementById(button.dataset.detailTarget);if(!detail)return;const opening=detail.hidden;detail.hidden=!opening;button.textContent=opening?'收起详情':'查看详情';const summary=button.closest('.air-msg')?.querySelector('.air-msg-summary');if(summary)summary.hidden=opening;});
  document.querySelectorAll('.air-persistent-card').forEach(card=>{let previousOpen=card.open;card.ontoggle=()=>{
    if(card.open===previousOpen)return; // Initial render is not a user edit.
    previousOpen=card.open;
    const kind=card.dataset.airCard;if(!kind)return;
    aiReportCollapsedCards[kind]=!card.open;
    airSaveLocalState();
  };});
  document.querySelectorAll('.air-location-site-refresh').forEach(button=>button.onclick=()=>airSearchLocationSite(+button.dataset.siteIndex));
  document.querySelectorAll('.air-location-site-address').forEach(input=>input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();airSearchLocationSite(+input.dataset.siteIndex);}});
  if(s("airSkipLocation")) s("airSkipLocation").onclick = airSkipLocation;
  if(s("airLocationSearchAgain")){
    const run=()=>airSearchLocationCandidates();
    s("airLocationSearchAgain").onclick=run;
  }
  if(s("airRetryLocation")) s("airRetryLocation").onclick = ()=>{aiReportLocationCandidates=[];aiReportLocationConfirmed=null;aiReportSiteSearches=[];aiReportSiteLocations=[];aiReportChat=aiReportChat.filter(m=>m.kind!=="locationCard");renderAiReportMsgs();airSaveState();};
  if(s("airConfirmParams")) s("airConfirmParams").onclick = aiReportConfirmParams;
  document.querySelectorAll(".air-kf-confirm").forEach(box=>box.addEventListener("change",airSyncConfirmButtonState));
  if(s("airConfirmAll")) s("airConfirmAll").onclick = ()=>{
    const boxes=document.querySelectorAll(".air-kf-confirm");
    const result=window.ProjectWorkflow?window.ProjectWorkflow.bulkConfirm(boxes):(Array.from(boxes).forEach(x=>x.checked=true),{total:boxes.length,changed:boxes.length});
    const btn=s("airConfirmAll"),state=s("airConfirmAllState");
    btn.textContent="已批量确认 "+result.total+" 项";btn.classList.add("done");
    if(state)state.textContent=result.changed?"请最后点击下方“确认，开始测算”":"全部项目此前已经确认";
    airSyncConfirmButtonState();
  };
  airSyncConfirmButtonState();
  document.querySelectorAll(".air-start-gen").forEach(button=>button.onclick=()=>airBatchWebPreflight(true));
  if(s("airBackgroundSearchGenerate"))s("airBackgroundSearchGenerate").onclick=()=>airBatchWebPreflight(false,true);
  if(s("airCheckMaterials")) s("airCheckMaterials").onclick = airCheckWholeReportMaterials;
  document.querySelectorAll(".air-open-calc-details").forEach(button=>button.onclick=airOpenCalcDetails);
  if(s('airChooseQuickCalc'))s('airChooseQuickCalc').onclick=()=>{if(airGenerationFlowLocked()||aiReportParamsConfirmed)return alert('当前测算已确认；请进入完整测算调整并明确采用，不能用快速模式覆盖。');aiReportCalculationMode='quick';airSaveState();renderSheet();};
  if(s('airChooseFullCalc'))s('airChooseFullCalc').onclick=()=>{aiReportCalculationMode='full';airSaveState();renderSheet();};
  if(s('airStartFullCalc'))s('airStartFullCalc').onclick=()=>airStartFullCalc(false);
  document.querySelectorAll(".air-open-calc-experience").forEach(button=>button.onclick=airOpenCalcExperienceLibrary);
  if(s("airApplyCalc"))s("airApplyCalc").onclick=airApplyCalcPreview;
  if(s("airRejectCalc"))s("airRejectCalc").onclick=()=>{aiReportPendingCalcChange=null;aiReportChat=aiReportChat.filter(m=>m.kind!=="calcPreview");airPush({role:"assistant",kind:"text",content:"已取消本次参数修改，当前正式测算和报告没有变化。"});airSaveState();};
  document.querySelectorAll(".air-act").forEach(b=>{ b.onclick = ()=>airDeliverAction(b.dataset.act); });
  document.querySelectorAll(".air-prompt").forEach(b=>{b.onclick=()=>{const inp=s("airInput");if(!inp)return;inp.value=b.dataset.prompt||"";airAutosize(inp);inp.focus();}});
  document.querySelectorAll(".air-material-ask").forEach(b=>{b.onclick=()=>{const inp=s("airInput");if(!inp)return;inp.value=b.dataset.prompt||"";airAutosize(inp);inp.focus();}});
  if(s("airMaterialExpandAll"))s("airMaterialExpandAll").onclick=()=>document.querySelectorAll(".air-material-chapter").forEach(x=>x.open=true);
  if(s("airMaterialCollapseAll"))s("airMaterialCollapseAll").onclick=()=>document.querySelectorAll(".air-material-chapter").forEach(x=>x.open=false);
  if(s("airBatchMaterialUpload"))s("airBatchMaterialUpload").onclick=()=>{
    aiReportMaterialTarget={batch:true,context:airCaptureMaterialContext()};const input=s("airMaterialFile");if(input){input.value="";input.click();}
  };
  if(s("airBatchWebSearch"))s("airBatchWebSearch").onclick=()=>airBatchWebPreflight(false);
  box.querySelectorAll(".air-material-upload").forEach(button=>button.onclick=()=>airOpenMaterialUpload(button));
  box.querySelectorAll(".air-web-search").forEach(button=>button.onclick=()=>{const context=airCaptureMaterialContext();return window.WebResearch?.searchFromButton(button,()=>airRefreshMaterialInventory(context)).catch(e=>{if(context.accepts())alert(e.message);});});
  box.querySelectorAll(".air-refine-requirement").forEach(button=>button.onclick=()=>{const context=airCaptureMaterialContext();let requirement=null;try{requirement=JSON.parse(decodeURIComponent(button.dataset.requirement||""));}catch(e){}window.WebResearch?.openRequirementRefinement(requirement,()=>airRefreshMaterialInventory(context));});
  if(s("airMaterialFile"))s("airMaterialFile").onchange=e=>aiReportMaterialTarget?.batch?airPrepareBatchMaterialFiles([...e.target.files]):airHandleMaterialFiles([...e.target.files]);
  document.querySelectorAll(".air-msg-copy").forEach(b=>{
    b.onclick = ()=>{
      const m = aiReportChat.find(x=>x.id===+b.dataset.copy);
      if(!m) return;
      navigator.clipboard.writeText(m.content||"").then(()=>{
        b.textContent = "已复制"; setTimeout(()=>{ b.textContent = "复制"; }, 1200);
      }).catch(()=>{});
    };
  });
  document.querySelectorAll(".air-msg-retry").forEach(b=>{
    b.onclick = ()=>{
      const m = aiReportChat.find(x=>x.id===+b.dataset.retry);
      if(!m || !m.retry || aiReportBusy) return;
      airRemoveMsg(m);
      airSetBusy(true);
      const done = ()=>airSetBusy(false);
      if(m.retry.type==="extract") airRunExtract(m.retry.text).then(done, done);
      else if(m.retry.type==="suggest") airRunSuggest().then(done, done);
      else if(m.retry.type==="survey") airRunSurvey().then(done, done);
    };
  });
  document.querySelectorAll(".air-stop-btn").forEach(b=>{
    b.onclick = ()=>{ aiReportStopFlag = true; b.disabled = true; b.textContent = "正在停止…"; };
  });
  document.querySelectorAll(".air-resume-btn,.air-resume-inline-btn").forEach(b=>{b.onclick=airResumeGeneration;});
  document.querySelectorAll(".air-open-preview-btn").forEach(b=>b.onclick=()=>airRestoreDocPaneIfNeeded());
  document.querySelectorAll(".air-open-completed-version").forEach(b=>b.onclick=()=>airOpenCompletedVersion(aiReportProgressMsg));
  document.querySelectorAll(".air-regenerate-btn").forEach(b=>b.onclick=()=>airRequestFullRegeneration());
  airRenderChips();
}

function airParamMeta(key){
  const m=aiReportSuggested&&aiReportSuggested.paramMeta&&aiReportSuggested.paramMeta[key];
  if(m)return m;
  const f=aiReportSuggested&&aiReportSuggested.keyFields&&aiReportSuggested.keyFields.find(x=>x.key===key);
  return {label:f&&f.label||key,unit:f&&f.pct?"%":""};
}
function airCalcPreviewHtml(){
  const p=aiReportPendingCalcChange;if(!p)return '<div class="air-card">预演已失效，请重新提出修改。</div>';
  const meta=airParamMeta(p.key),fmt=n=>Number(n).toLocaleString("zh-CN",{maximumFractionDigits:2});
  const rows=p.diff.slice(0,8).map(x=>'<tr><td>'+escapeHtml(x.label)+'</td><td>'+fmt(x.before)+'</td><td>'+fmt(x.after)+'</td><td class="'+(x.delta>=0?'pos':'neg')+'">'+(x.delta>=0?'+':'')+fmt(x.delta)+(x.deltaPct==null?'':'（'+(x.deltaPct>=0?'+':'')+x.deltaPct.toFixed(1)+'%）')+'</td></tr>').join("");
  const anomalies=p.anomalies||[];
  const chainRows=p.impacted.slice(0,12).map(x=>'<tr><td>'+escapeHtml(x.chapter||'')+'</td><td>'+escapeHtml(x.title||'')+'</td><td>'+escapeHtml((x.metrics||[]).map(m=>m.label).join('、')||p.diff.map(d=>d.label).slice(0,3).join('、'))+'</td><td>'+(x.locked?'人工锁定':'可同步')+'</td></tr>').join('');
  return '<div class="air-card"><b>测算修改预演（尚未写入）</b><div style="margin:8px 0;">'+escapeHtml(meta.label)+'：<b>'+fmt(p.before)+'</b> → <b>'+fmt(p.after)+'</b> '+escapeHtml(meta.unit||'')+'</div>'
    +(anomalies.length?'<div class="wf-preview-warn">异常检测：'+anomalies.map(x=>escapeHtml(x.label+'：'+x.message)).join('<br>')+'</div>':'<div style="color:var(--ok-green);font-size:12px;">硬规则异常检测通过</div>')
    +'<table class="rpt"><tr><th>指标</th><th>修改前</th><th>修改后</th><th>变化</th></tr>'+rows+'</table>'
    +'<div style="font-size:12px;margin-top:8px;">预计影响 '+p.impacted.length+' 个小节，其中 '+p.impacted.filter(x=>x.locked).length+' 个已人工锁定。</div>'
    +(chainRows?'<details style="margin-top:8px;"><summary style="cursor:pointer;color:var(--bp-deep);">查看“参数 → 指标 → 章节”依赖路径</summary><div style="overflow:auto;max-height:260px;"><table class="rpt"><tr><th>章节</th><th>小节</th><th>受影响指标</th><th>同步策略</th></tr>'+chainRows+'</table></div></details>':'')
    +'<div style="display:flex;gap:8px;margin-top:10px;"><button class="btn" id="airApplyCalc" '+(anomalies.some(x=>x.severity==="error")?'disabled':'')+'>确认采用并形成新版本</button><button class="btn ghost" id="airRejectCalc">取消</button></div></div>';
}
function airBuildCalcPreview(key,value){
  if(!calcParams||!calcResult)throw new Error("当前项目还没有可预演的正式测算");
  if(!(key in calcParams))throw new Error("当前测算不存在参数 "+key);
  const after=Number(value);if(!Number.isFinite(after))throw new Error("新值不是有效数字");
  const next=Object.assign({},calcParams,{[key]:after});
  const nextResult=runCalcEngine(calcType||calcResult.__ctype,next);nextResult.__ctype=calcType||calcResult.__ctype;
  const anomalies=window.ParamGovernance?ParamGovernance.anomalyChecks(calcType||calcResult.__ctype,next,pgParamDefs(calcType||calcResult.__ctype),CALC_CFG.paramrules&&CALC_CFG.paramrules[calcType||calcResult.__ctype]):[];
  const diff=ProjectWorkflow.summaryDiff(calcResult.summary,nextResult.summary),impactGraph=window.ReportDependency?ReportDependency.impactFromChanges({calcType:calcType||calcResult.__ctype,changedKeys:[key],beforeSummary:calcResult.summary,afterSummary:nextResult.summary,chapters}):null;
  return {calcType:calcType||calcResult.__ctype,key,before:calcParams[key],after:next[key],params:next,result:nextResult,diff,anomalies,impacted:ProjectWorkflow.impactedSections(chapters,[key]),impactGraph};
}
function airApplyCalcPreview(){
  const p=aiReportPendingCalcChange;if(!p)return;
  calcType=p.calcType;calcParams=p.params;calcResult=p.result;calcResult.__ctype=p.calcType;scParams=calcParams;scResult=calcResult;
  const snap=ProjectWorkflow.createCalcSnapshot(projectWorkflow,p.calcType,calcParams,calcResult,{reason:"对话确认修改 "+airParamMeta(p.key).label,confirmedBy:typeof getUser==="function"?getUser():""});
  const hits=ProjectWorkflow.markImpacted(chapters,[p.key],airParamMeta(p.key).label+"已更新为 "+p.after+"；当前正文依据旧测算快照");
  aiReportChat=aiReportChat.filter(m=>m.kind!=="calcPreview");aiReportPendingCalcChange=null;
  airPush({role:"assistant",kind:"text",content:"已确认采用并形成测算V"+snap.version+"。共标记"+hits.length+"个受影响小节；锁定小节只提示复核，不会自动覆盖。请进入「可研生成→复核与签发」，点击“只更新未锁定的受影响章节”。"});
  saveDraft();airSaveState();renderAiReportMsgs();
}

function airRegisterAgentTools(){
  if(aiReportAgentRegistered||!window.AgentCore)return;aiReportAgentRegistered=true;const AC=window.AgentCore;window.WebResearch?.registerAgentTools?.();
  AC.registerTool("get_current_feasibility_project",{schema:{type:"function",function:{name:"get_current_feasibility_project",description:"读取当前可研项目、当前测算版本和报告状态，不修改数据",parameters:{type:"object",properties:{}}}},run:()=>JSON.stringify({project,calcType:calcType||(calcResult&&calcResult.__ctype),params:calcParams,summary:calcResult&&calcResult.summary,calcVersion:(projectWorkflow.calcSnapshots||[]).length,reportVersion:(projectWorkflow.reportVersions||[]).length,stale:chapters.reduce((n,c)=>n+c.sections.filter(s=>s.syncStatus==="stale"||s.syncStatus==="locked-stale").length,0)})});
  AC.registerTool("diagnose_feasibility_project",{schema:{type:"function",function:{name:"diagnose_feasibility_project",description:"对当前可研项目做一次完整、只读、可追溯的综合诊断。用户问‘项目怎么样’‘测算是否合理’‘哪里可以提升’‘主要风险和优先改进项’时必须优先调用。工具统一汇总白箱财务指标、硬规则异常、敏感参数、参数来源质量、报告待同步/锁定状态、确定性审查问题，并检索知识库依据；不会修改任何数据。",parameters:{type:"object",properties:{focus:{type:"string",description:"用户关注方向，例如综合、财务、参数、报告、风险；默认综合"}},required:[]}}},label:a=>"🩺 运行项目综合诊断"+(a.focus?"（"+a.focus+"）":""),run:async a=>{
    const type=calcType||(calcResult&&calcResult.__ctype)||(aiReportSuggested&&aiReportSuggested.calcType)||null;
    const defs=type&&typeof pgParamDefs==="function"?pgParamDefs(type):[];
    const anomalies=window.ParamGovernance&&type&&calcParams?ParamGovernance.anomalyChecks(type,calcParams,defs,(CALC_CFG.paramrules&&CALC_CFG.paramrules[type])||[]):[];
    // 只有后台真实敏感性分析结果才进入诊断；规则优先级临时排序不能冒充敏感性结论。
    const sensCfg=type&&CALC_CFG.sensitivity&&CALC_CFG.sensitivity[type];
    const sensitivity=window.ParamGovernance&&sensCfg&&Array.isArray(sensCfg.table)&&sensCfg.table.length?ParamGovernance.classifyParameters(sensCfg.table):[];
    const sections=chapters.flatMap(c=>c.sections.map((s,si)=>({cn:c.cn,chapter:c.name,si,title:s.t,status:s.syncStatus||"current",locked:!!s.locked,pendingRevision:!!s.pendingRevision,hasContent:!!(s.content||s.editedHtml)})));
    let reviewIssues=[];try{reviewIssues=typeof runAudit==="function"?runAudit():[];}catch(e){}
    let knowledgeEvidence=[];
    try{
      const focus=String(a.focus||"综合").slice(0,40),q=[project.name,project.location,AI_TYPE_CN[type]||project.type,focus,"可行性 财务风险 优化建议"].filter(Boolean).join(" ");
      const rr=await fetch("/api/rag",{method:"POST",headers:Object.assign({"Content-Type":"application/json"},authHeaders()),body:JSON.stringify({action:"query",query:q,topK:5})});
      const rd=await rr.json();if(rd.ok)knowledgeEvidence=(rd.matches||[]).map(m=>({title:m.title,chapter:m.chapter||"",score:Number(m.score)||0,matchTier:Number(m.score)>=0.85?"高":Number(m.score)>=0.7?"中":"低，仅供参考",lifecycle:m.lifecycle||"valid",excerpt:String(m.text||"").slice(0,260)}));
    }catch(e){}
    return JSON.stringify(ProjectWorkflow.buildProjectDiagnostic({project,calcType:type,params:calcParams,summary:calcResult&&calcResult.summary,anomalies,sensitivity,sources:aiReportSuggested&&aiReportSuggested.sources,paramMeta:aiReportSuggested&&aiReportSuggested.paramMeta,sections,reviewIssues,knowledgeEvidence}));
  }});
  AC.registerTool("preview_feasibility_parameter_change",{schema:{type:"function",function:{name:"preview_feasibility_parameter_change",description:"预演一个测算参数的新值。只计算差异和受影响章节，不会保存，参数名必须使用当前项目中的内部key",parameters:{type:"object",properties:{key:{type:"string",description:"参数内部key"},value:{type:"number",description:"候选新值；比例参数用0到1"}},required:["key","value"]}}},validate:a=>a&&typeof a.key==="string"&&Number.isFinite(a.value)?{ok:true}:{ok:false,error:"必须提供参数key和数字value"},run:a=>{aiReportPendingCalcChange=airBuildCalcPreview(a.key,a.value);return JSON.stringify({status:"preview_only",parameter:Object.assign({key:a.key},airParamMeta(a.key)),before:aiReportPendingCalcChange.before,after:aiReportPendingCalcChange.after,metricChanges:aiReportPendingCalcChange.diff.slice(0,10),anomalies:aiReportPendingCalcChange.anomalies,impactedSections:aiReportPendingCalcChange.impacted});},label:a=>"预演参数修改："+airParamMeta(a.key).label});
  AC.registerTool("find_feasibility_impacted_sections",{schema:{type:"function",function:{name:"find_feasibility_impacted_sections",description:"查询一个或多个测算参数经由哪些白箱指标影响哪些可研章节，不修改报告",parameters:{type:"object",properties:{keys:{type:"array",items:{type:"string"}}},required:["keys"]}}},run:a=>JSON.stringify(window.ReportDependency?ReportDependency.buildGraph({calcType:calcType||(calcResult&&calcResult.__ctype),paramKeys:a.keys||[],chapters}):ProjectWorkflow.impactedSections(chapters,a.keys||[]))});
  AC.registerTool("get_feasibility_section_status",{schema:{type:"function",function:{name:"get_feasibility_section_status",description:"查看当前报告每节的最新、待同步、人工锁定和候选修改状态",parameters:{type:"object",properties:{}}}},run:()=>JSON.stringify(chapters.flatMap(c=>c.sections.map((s,si)=>({cn:c.cn,chapter:c.name,si,title:s.t,status:s.syncStatus||"current",locked:!!s.locked,pendingRevision:!!s.pendingRevision}))))});
  AC.registerTool("get_feasibility_section_content",{schema:{type:"function",function:{name:"get_feasibility_section_content",description:"按小节标题读取当前可研正文，不修改内容",parameters:{type:"object",properties:{title:{type:"string"}},required:["title"]}}},run:a=>{const q=String(a.title||"");const hits=chapters.flatMap(c=>c.sections.map((s,si)=>({c,s,si}))).filter(x=>x.s.t.includes(q)||q.includes(x.s.t));return JSON.stringify(hits.slice(0,5).map(x=>({cn:x.c.cn,chapter:x.c.name,si:x.si,title:x.s.t,content:x.s.editedHtml?blocksToSource(x.s.editedHtml):x.s.content,locked:!!x.s.locked})));}});
  AC.registerTool("get_section_generation_logic",{schema:{type:"function",function:{name:"get_section_generation_logic",description:"查询某个可研小节应按什么逻辑写、需要什么材料、输出什么表格或图示。只读取已发布公司逻辑，不修改规则。",parameters:{type:"object",properties:{title:{type:"string",description:"小节标题或关键词"}},required:["title"]}}},run:async a=>{
    if(!window.ReportLogicCore)return JSON.stringify({ok:false,error:"逐小节生成逻辑模块未加载"});
    const type=(calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent");await ReportLogicCore.load(type);
    const q=String(a.title||""),hits=chapters.flatMap(c=>c.sections.map((s,si)=>({c,s,si}))).filter(x=>x.s.t.includes(q)||q.includes(x.s.t)||x.c.name.includes(q));
    const targets=hits.length?hits.slice(0,5):chapters.flatMap(c=>c.sections.map((s,si)=>({c,s,si}))).slice(0,0);
    const businessScenario=airBusinessScenario();return JSON.stringify({ok:true,version:ReportLogicCore.overview(type,{businessScenario}),sections:targets.map(x=>({chapter:x.c.name,title:x.s.t,rules:ReportLogicCore.match(type,x.c.name,x.s.t,{businessScenario,projectText:[project.name,project.type,project.location,project.desc].filter(Boolean).join(" ")}).map(r=>({id:r.id,sourceNo:r.sourceNo,subsection:r.subsection,pointTitle:r.pointTitle,requiredSources:r.requiredSources,writingLogic:r.writingLogic,outputForm:r.outputForm,importance:r.importance,generationMode:r.generationMode}))}))});
  }});
  AC.registerTool("check_section_material_requirements",{schema:{type:"function",function:{name:"check_section_material_requirements",description:"检查单个章节或全报告需要哪些材料和数据，区分已确认找到、系统规则、需知识库检索、需网上检索、需数据接口、需测算引擎和需人工上传。‘需检索’不等于一定能找到。用户要求全表时必须返回当前项目类型的全部逻辑项，不得省略。",parameters:{type:"object",properties:{title:{type:"string",description:"章节标题、关键词；填写‘全报告’可取得当前逻辑库完整台账"}}}}},run:async a=>{
    if(!window.ReportLogicCore)return JSON.stringify({ok:false,error:"逐小节生成逻辑模块未加载"});
    try{
      const context=airCaptureMaterialContext(),inventory=await airPrepareMaterialInventory(context.type,context),q=String(a&&a.title||"").trim(),all=!q||/全报告|全部|所有|完整|\d+项/.test(q),nq=ReportLogicCore.normalize(q);
      const compact=item=>({sourceNo:item.sourceNo,code:item.code,chapter:item.chapter,title:item.title,requiredSources:item.requiredSources,sourceKinds:item.sourceKinds,missing:item.missing,ready:item.ready,status:item.status,conditionId:item.conditionId,applicable:item.applicable,blocking:item.blocking});
      if(all)return JSON.stringify({ok:true,scope:"all",version:inventory.version,fieldCount:inventory.fieldCount,total:inventory.total,summary:inventory.summary,chapters:inventory.chapters.map(g=>({chapter:g.chapter,total:g.total,counts:g.counts,items:g.items.map(compact)}))});
      const hits=inventory.items.filter(item=>[item.code,item.chapter,item.section,item.title].filter(Boolean).some(text=>ReportLogicCore.normalize(text).includes(nq)||nq.includes(ReportLogicCore.normalize(text))));
      return JSON.stringify({ok:true,scope:"matched",version:inventory.version,fieldCount:inventory.fieldCount,total:hits.length,summary:inventory.summary,items:hits.map(compact)});
    }catch(error){return JSON.stringify({ok:false,error:error.message,notice:"清单暂未读到，不能判断指标已具备。"});}
  }});
  AC.registerTool("propose_feasibility_section_revision",{schema:{type:"function",function:{name:"propose_feasibility_section_revision",description:"为一个明确小节生成候选修改稿，不覆盖正式正文；用户可在右侧报告预览或复核页接受、拒绝",parameters:{type:"object",properties:{title:{type:"string"},instruction:{type:"string"}},required:["title","instruction"]}}},validate:a=>a&&String(a.title||"").trim()&&String(a.instruction||"").trim()?{ok:true}:{ok:false,error:"必须提供小节标题和修改要求"},run:airProposeSectionRevision,label:a=>"生成章节候选稿："+a.title});
}
async function airRunAgent(text){
  const materialRequest=window.ReportLogicCore&&airWantsFullMaterialTable(text)?airCaptureMaterialContext():null;
  const researchChat=window.ResearchUI?.active()?ResearchUI.capture('chat'):null;
  if(researchChat)await ResearchUI.guard(researchChat);
  const AgentCore={run:options=>window.AgentCore.run({...options,...(researchChat?{research:researchChat,isContextCurrent:()=>ResearchUI.accepts(researchChat)}:{})})};
  airRegisterAgentTools();const loading=airPushLoading("正在结合当前项目、测算和报告状态处理…");
  try{
    if(materialRequest){const table=await airFullMaterialTableMarkdown();airRequireMaterialContext(materialRequest);airResolve(loading,{kind:"text",content:table});airSaveState();return;}
    const meta=Object.entries(aiReportSuggested&&aiReportSuggested.paramMeta||{}).map(([k,m])=>k+"="+m.label+(m.unit?'('+m.unit+')':'')).join("；");
    const history=aiReportChat.filter(m=>m.kind==="text"&&(m.role==="user"||m.role==="assistant")).slice(-10).map(m=>({role:m.role,content:m.content}));
    const logicTotal=window.ReportLogicCore?.overview(calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent")?.ruleCount||0;
    const res=await AgentCore.run({system:"你是当前可研项目的持续协作助手。项目已有白箱测算和报告。用户询问某节怎么写、需要什么表格/材料时，必须调用get_section_generation_logic；用户询问还缺什么资料、为什么不能直接生成时，必须调用check_section_material_requirements，按‘已确认找到、系统规则、需知识库检索、需网上检索、需数据接口取得、需测算引擎取得、需人工上传、重要阻断项’说明。‘需检索’只表示路径，不代表一定能找到；不得把缺失资料说成已有。用户要求全报告材料表、完整清单或当前全部"+logicTotal+"项时，调用工具时title传‘全报告’，必须按章节输出完整Markdown表格，不得只给摘要或省略后续行。用户问‘项目怎么样’‘测算是否合理’‘哪里可以提升’‘主要风险/改进优先级’等开放式综合判断时，必须首先调用diagnose_feasibility_project，并严格按诊断底稿回答：先给总体判断，再按高/中/提示列建议，每条说明依据类型；财务数字只能引用metrics，硬规则只能引用hardRuleAnomalies，行业比较只能引用knowledgeEvidence；数据缺失必须直说暂无，AI推断必须明确标为判断。用户要求修改测算参数时，必须调用preview_feasibility_parameter_change，只能预演，绝不能声称已修改。用户只问影响范围时调用find_feasibility_impacted_sections。用户明确要求修改某个小节文字时，先用get_feasibility_section_content核对，再调用propose_feasibility_section_revision生成候选稿；候选稿不等于已采用，必须提示用户可直接在右侧报告预览接受或拒绝，也可到复核页处理。不要自行计算IRR/NPV。参数中文与key目录："+meta+"。比例参数工具值必须用0到1，例如90%传0.9。",messages:history,tools:["diagnose_feasibility_project","get_current_feasibility_project","preview_feasibility_parameter_change","find_feasibility_impacted_sections","get_feasibility_section_status","get_feasibility_section_content","get_section_generation_logic","check_section_material_requirements","propose_feasibility_section_revision","get_calc_summary","search_knowledge_base","get_review_issues"],maxRounds:4,selfCheck:false,traceQuery:text,onTrace:lines=>{loading.content=(lines&&lines.length?lines[lines.length-1]:"正在处理")+"…";renderAiReportMsgs();}});
    if(researchChat)await ResearchUI.guard(researchChat);
    airResolve(loading,{kind:"text",content:res.text||"已处理。"});
    if(aiReportPendingCalcChange)airPush({role:"assistant",kind:"calcPreview"});
    airSaveState();
  }catch(e){if(!materialRequest||materialRequest.accepts())airResolve(loading,{kind:"text",content:"处理失败："+e.message});}
}

/* ================= 云端存档：刷新页面不用从头再来（只覆盖对话进度，不含生成中的报告正文——
   报告正文走 report.js 自己那套草稿存档） ================= */
function airSerializableState(){
  const pendingTaskKeys=(aiReportPendingTasks||[]).filter(t=>!reportHasVisibleBody(t.s)).map(t=>({cn:t.c.cn,si:t.si}));
  const chat = [];
  aiReportChat.forEach(m=>{
    if(m.kind==="loading"||m.kind==="materialCheck") return; // 瞬时态/可重算材料清单，不必存
    if(m.kind==="genProgress"){chat.push(window.ProjectWorkflow?.persistedGenerationProgress?ProjectWorkflow.persistedGenerationProgress(m,pendingTaskKeys.length):{role:"assistant",kind:"genProgress",total:m.total,done:m.done,failed:m.failed,active:false,stopped:pendingTaskKeys.length>0&&Number(m.done||0)<Number(m.total||0)});return;}
    if(m.kind==="calcPreview")return;
    if(m.kind==="typeTag"){ chat.push({role:m.role, kind:"typeTag", content:m.content||"", calcType:m.calcType}); return; }
    if(m.kind==="materialResult"){chat.push({role:m.role,kind:"materialResult",content:"",files:airInitialMaterialRows(m),extractionStatus:m.extractionStatus||"extracted"});return;}
    if(m.kind==="locationCard"||m.kind==="locationResult"){chat.push({role:m.role,kind:m.kind,content:"",sites:m.sites||(m.kind==="locationResult"?aiReportSiteLocations:aiReportSiteSearches)||[]});return;}
    chat.push({role:m.role, kind:m.kind, content:m.content||""});
  });
  return { savedAt:Date.now(),stateRevision:aiReportStateRevision,stage:airCurrentStage(),chat,extracted:aiReportExtracted,suggested:aiReportSuggested,hasDoc:aiReportHasDoc,paramsConfirmed:aiReportParamsConfirmed,calculationMode:aiReportCalculationMode,
    materialCheckOpen:aiReportChat.some(m=>m.kind==="materialCheck"),
    collapsedCards:Object.assign({},aiReportCollapsedCards),
    locationCandidates:aiReportLocationCandidates,locationConfirmed:aiReportLocationConfirmed,siteSearches:aiReportSiteSearches,siteLocations:aiReportSiteLocations,
    calcType:calcType||(calcResult&&calcResult.__ctype)||null,calcParams:calcParams||null,calcSummary:calcResult&&calcResult.summary||null,
    currentCalcSnapshotId:projectWorkflow&&projectWorkflow.currentCalcSnapshotId||null,currentReportVersionId:projectWorkflow&&projectWorkflow.currentReportVersionId||null,
    pendingTaskKeys };
}
function airSaveState(){
  // 读取失败时不可把不完整的左栏回写覆盖服务器会话；正文仍走独立草稿保存。
  if(aiReportRestoreLoading||aiReportRestoreError)return Promise.resolve(false);
  if(window.ResearchUI?.active())return ResearchUI.save();
  if(window.ResearchUI?.legacyAbandoned?.())return Promise.resolve(false);
  aiReportStateRevision++;
  const state=airSerializableState();
  const savedProjectId=currentProjectId;
  const savedResearchEpoch=typeof projectWorkflow!=='undefined'?Number(projectWorkflow?.management?.legacyResearchEpoch)||0:0;
  airSaveLocalState(state); // 异步保存完整本机副本，未完成时刷新会提醒。
  aiReportStateSaveInFlight=aiReportStateSaveInFlight.catch(()=>false).then(async()=>{
    try{const response=await fetch("/api/aireport", {method:"POST",
      headers: Object.assign({"Content-Type":"application/json"}, authHeaders()),
      body: JSON.stringify({action:"saveState",projectId:savedProjectId||undefined,state,legacyResearchEpoch:savedResearchEpoch})});return response.ok;
    }catch(e){return false;}
  });
  return aiReportStateSaveInFlight;
}
function airRestoredConfirmation(state){
  if(!state)return false;
  if(state.paramsConfirmed===true)return true;
  if(state.paramsConfirmed===false)return false;
  const chat=Array.isArray(state.chat)?state.chat:[];
  return !!(state.calcParams&&chat.some(m=>m&&["genProgress","deliver"].includes(m.kind)));
}
function airHasRestorableState(state){
  return !!(state&&typeof state==="object"&&(state.extracted||state.suggested||state.calcParams||state.hasDoc||(Array.isArray(state.chat)&&state.chat.length)));
}
function airWorkspaceCalcType(workflow,fallback){
  const snapshot=(workflow?.calcSnapshots||[]).find(item=>item&&item.id===workflow?.currentCalcSnapshotId);
  return ["rent","sale","gaibao"].includes(snapshot?.calcType)?snapshot.calcType:fallback;
}
function airCaptureRestoreContext(){
  const epoch=aiReportRestoreEpoch,projectId=currentProjectId,researchMode=!!window.ResearchUI?.active();
  // 复用只读身份令牌；查看者也应能恢复工具，不要求编辑权限。
  const token=researchMode?ResearchUI.capture("export"):null;
  return {researchMode,accepts:()=>epoch===aiReportRestoreEpoch&&projectId===currentProjectId&&researchMode===!!window.ResearchUI?.active()&&(!researchMode||ResearchUI.accepts(token))};
}
function airRenderRestoreStatus(){
  const el=document.getElementById("airRestoreStatus");if(!el)return;
  el.style.cssText="margin-top:8px;font-size:12px;color:"+(aiReportRestoreError?"#b42318":"var(--ink-soft)");
  el.textContent=aiReportRestoreLoading?"正在恢复当前项目工具…":aiReportRestoreError?"AI会话未完整读取，已保留当前项目正文与参数；会话同步暂停。"+aiReportRestoreError:"";
  if(aiReportRestoreError&&!aiReportRestoreLoading){const button=document.createElement("button");button.type="button";button.className="btn ghost";button.textContent="重试恢复";button.onclick=()=>{aiReportChatLoaded=false;void airLoadState();};el.appendChild(button);}
  document.querySelectorAll(".air-module-bar [data-module]").forEach(button=>{button.disabled=aiReportRestoreLoading;});
  const send=document.getElementById("airSend");if(send)send.disabled=aiReportRestoreLoading||aiReportBusy;
}
function airHydrateCurrentWorkspace(){
  const hasBody=chapters.some(c=>(c.sections||[]).some(reportHasVisibleBody));
  const hasSavedData=hasBody||!!calcParams||!!kbEntries.length||!!currentProjectId&&!!project.name||window.ProjectWorkflow?.aiReportShouldSeedProject(aiReportEntryContext);
  if(!hasSavedData)return false;
  let changed=false;
  const type=airWorkspaceCalcType(projectWorkflow,domainKey==="baozhang_gaibao"?"gaibao":calcType||rptCtype||"rent");
  const seed=window.ProjectWorkflow?.aiReportProjectSeed(Object.assign({},project,aiReportEntryContext||{}),projectWorkflow,domainKey);
  if(!aiReportExtracted&&seed){aiReportExtracted=Object.assign({},seed,{calcType:type});changed=true;}
  else if(aiReportExtracted)airFillCurrentProjectGaps();
  if(aiReportExtracted&&!aiReportChat.some(m=>m.kind==="infoCard")){aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"infoCard",content:""});changed=true;}
  // 报告草稿已有测算，不等于AI会话已确认推荐参数。只恢复查看卡，不伪造确认与来源。
  if(calcParams&&calcResult&&!aiReportChat.some(m=>m.kind==="calcResult")){
    aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"calcResult",content:"已恢复当前项目保存的财务测算。可查看参数和结果；未自动确认新的AI推荐参数。"});changed=true;
  }
  if(hasBody)aiReportHasDoc=true;
  return changed;
}
function airSeedCurrentProject(){
  const seed=window.ProjectWorkflow&&ProjectWorkflow.aiReportProjectSeed(Object.assign({},project,aiReportEntryContext||{}),projectWorkflow,domainKey);
  if(!seed||aiReportExtracted)return false;
  aiReportExtracted=seed;aiReportHasDoc=chapters.some(c=>c.sections.some(reportHasVisibleBody));
  const option=AI_CATEGORY_OPTIONS.find(x=>x.key===seed.calcType);
  if(option)aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"typeTag",content:option.label,calcType:seed.calcType});
  aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"infoCard",content:""});
  renderAiReportMsgs();
  if(aiReportHasDoc)airRestoreDocPaneIfNeeded();
  return true;
}
function airFillCurrentProjectGaps(){
  const seed=window.ProjectWorkflow&&ProjectWorkflow.aiReportProjectSeed(Object.assign({},project,aiReportEntryContext||{}),projectWorkflow,domainKey);
  if(!seed||!aiReportExtracted)return false;
  ["projectName","location","owner","businessScenario","landArea","landPrice","startYear","landNature","desc"].forEach(key=>{if(aiReportExtracted[key]==null||aiReportExtracted[key]==="")aiReportExtracted[key]=seed[key];});
  if(!Array.isArray(aiReportExtracted.analysisSites)||!aiReportExtracted.analysisSites.length)aiReportExtracted.analysisSites=seed.analysisSites;
  if(!aiReportExtracted.calcType)aiReportExtracted.calcType=airWorkspaceCalcType(projectWorkflow,seed.calcType);
  return true;
}
async function airRestoreMaterialCheck(state,context=airCaptureRestoreContext()){
  const chat=Array.isArray(state&&state.chat)?state.chat:[],hasReportFlow=!!(state&&(state.hasDoc||["generating","paused","delivered"].includes(state.stage)||chat.some(m=>m&&["genProgress","deliver","generationIncomplete"].includes(m.kind))));
  if(!(state?.materialCheckOpen||hasReportFlow)||!window.ReportLogicCore||aiReportChat.some(m=>m.kind==="materialCheck"))return;
  const type=state.calcType||calcType||(calcResult&&calcResult.__ctype)||rptCtype||"rent";
  try{
    if(!context.accepts())return;
    const current=airCaptureMaterialContext(),capture={...current,accepts:()=>context.accepts()&&current.accepts()};
    const inventory=await airPrepareMaterialInventory(type,capture);
    if(!capture.accepts()||aiReportChat.some(m=>m.kind==="materialCheck"))return;
    aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"materialCheck",inventory});
  }catch(e){console.warn("恢复材料完整性台账失败",e);}
}
async function airLoadState(){
  if(aiReportChatLoaded) return;
  // 直接刷新到AI可研时，项目正文会在大纲和项目接口完成后才恢复。
  // 此时若用空的chapters纠正进度，会把真实27/42误写成0/0；等待restoreDraft后的第二次渲染再加载AI会话。
  if(currentProjectId&&!chapters.length)return;
  let context;try{context=airCaptureRestoreContext();}catch{return;}
  const retrying=!!aiReportRestoreError;
  aiReportChatLoaded = true;
  if(aiReportChat.length&&!retrying){
    airHydrateCurrentWorkspace();
    await airRestoreMaterialCheck({hasDoc:aiReportHasDoc,calcType:airWorkspaceCalcType(projectWorkflow,calcType)},context);
    if(!context.accepts())return;
    airRepairFlowCards();renderAiReportMsgs();return;
  } // 已有会话只补当前草稿工具，不覆盖
  aiReportRestoreLoading=true;aiReportRestoreError="";airRenderRestoreStatus();
  try{
    const researchMode=context.researchMode;
    const localState=researchMode?null:await airLoadDurableLocalState();
    if(!context.accepts())return;
    const q=currentProjectId?"?projectId="+encodeURIComponent(currentProjectId):"";
    const researchState=researchMode?ResearchUI.state():null;
    let d;
    try{
      if(researchMode)d={ok:true,state:airHasRestorableState(researchState?.aiReport)?researchState.aiReport:researchState?.legacySnapshot};
      else{const response=await fetch("/api/aireport"+q,{headers:authHeaders()});d=await response.json();if(!response.ok||!d.ok)throw new Error("会话接口读取失败，请重试。");}
    }catch(error){if(!context.accepts())return;aiReportRestoreError=error.message||"网络异常，请重试。";d={ok:false};}
    if(!context.accepts())return;
    const serverState=(d.ok&&d.state)?d.state:null;
    // 若用户刚完成一步就刷新，网络保存可能还在途中；优先采用时间更新的本地即时状态。
    const state=localState&&Number(localState.savedAt)>Number(serverState&&serverState.savedAt||0)?localState:(serverState||localState);
    if(airHasRestorableState(state)){
      aiReportCollapsedCards=Object.assign({params:null,materials:null},state.collapsedCards||{});
      aiReportChat = (Array.isArray(state.chat)?state.chat:[]).map(m=>Object.assign({id: ++aiReportMsgSeq}, m));
      aiReportStateRevision=Math.max(aiReportStateRevision,Number(state.stateRevision)||0);
      aiReportExtracted = state.extracted || null;
      airFillCurrentProjectGaps();
      aiReportSuggested = state.suggested || null;
      aiReportCalculationMode=state.calculationMode==='full'?'full':state.calculationMode==='quick'||state.paramsConfirmed?'quick':'full';
      aiReportLocationCandidates=Array.isArray(state.locationCandidates)?state.locationCandidates:[];
      aiReportLocationConfirmed=state.locationConfirmed||null;
      aiReportSiteSearches=Array.isArray(state.siteSearches)?state.siteSearches:[];
      aiReportSiteLocations=Array.isArray(state.siteLocations)?state.siteLocations:[];
      aiReportHasDoc=!!state.hasDoc||chapters.some(c=>(c.sections||[]).some(reportHasVisibleBody));
      aiReportParamsConfirmed=airRestoredConfirmation(state);
      if(state.calcType)calcType=state.calcType;
      if(aiReportParamsConfirmed&&state.calcParams){calcParams=state.calcParams;try{calcResult=runCalcEngine(calcType,calcParams);calcResult.__ctype=calcType;scParams=calcParams;scResult=calcResult;if(calcType==="gaibao")calcResult.sens=computeSensitivity(calcParams);}catch(e){aiReportParamsConfirmed=false;}}
      let repairedState=airHydrateCurrentWorkspace();repairedState=airRepairFlowCards()||repairedState;
      await airRestoreMaterialCheck(state,context);
      if(!context.accepts())return;
      aiReportProgressMsg=[...aiReportChat].reverse().find(m=>m.kind==="genProgress")||null;
      const historicalLogicProgress=aiReportProgressMsg&&window.ProjectWorkflow?.historicalProgressDuringLogicRevision?ProjectWorkflow.historicalProgressDuringLogicRevision(projectWorkflow,chapters,aiReportProgressMsg):null;
      if(historicalLogicProgress){
        Object.assign(aiReportProgressMsg,historicalLogicProgress.progress);
        repairedState=historicalLogicProgress.repaired||repairedState;
      }else if(aiReportProgressMsg&&window.ProjectWorkflow?.recoverCompletedReport){
        const recovered=ProjectWorkflow.recoverCompletedReport(chapters,projectWorkflow,aiReportProgressMsg);
        if(recovered.recovered){chapters=recovered.chapters;aiReportProgressMsg.reportVersionId=recovered.version.id;aiReportProgressMsg.reportVersion=Number(recovered.version.version)||null;aiReportProgressMsg.recoveredFromMismatch=false;repairedState=true;saveDraft();}
      }
      aiReportPendingTasks=[];
      chapters.filter(c=>c.checked!==false).forEach(c=>(c.sections||[]).forEach((s,si)=>{if(!reportHasVisibleBody(s))aiReportPendingTasks.push({c,s,si});}));
      if(!historicalLogicProgress&&aiReportProgressMsg&&window.ProjectWorkflow?.reconcileGenerationProgress){
        const reconciled=ProjectWorkflow.reconcileGenerationProgress(aiReportProgressMsg,chapters);
        if(reconciled.repaired){
          Object.assign(aiReportProgressMsg,reconciled.progress);
          repairedState=true;
        }
        if(!aiReportProgressMsg.reportVersion&&!aiReportProgressMsg.targetReportVersion){aiReportProgressMsg.targetReportVersion=ProjectWorkflow.nextReportVersionNumber(projectWorkflow);repairedState=true;}
        if(reconciled.status.complete&&airReportGenerationStatus().complete&&!airCompletedVersionForProgress(aiReportProgressMsg)&&window.ProjectWorkflow?.createReportVersion){
          const version=ProjectWorkflow.createReportVersion(projectWorkflow,chapters,currentReportVersionMeta("刷新恢复时补建完成版本"));aiReportProgressMsg.reportVersionId=version&&version.id||null;aiReportProgressMsg.reportVersion=Number(version&&version.version)||null;repairedState=true;saveDraft();
        }
      }
      repairedState=airRepairFlowCards()||repairedState;
      if(aiReportHasDoc&&chapters.length)airRestoreDocPaneIfNeeded();
      renderAiReportMsgs();
      // 工具恢复只补界面；不因打开项目自动创建/覆盖独立AI会话。
    }else{
      airHydrateCurrentWorkspace();
      await airRestoreMaterialCheck({hasDoc:aiReportHasDoc,calcType:airWorkspaceCalcType(projectWorkflow,calcType)},context);
      if(!context.accepts())return;
      airRepairFlowCards();
      renderAiReportMsgs();
    }
  }catch(e){
    if(!context.accepts())return;
    aiReportRestoreError="恢复工具失败，请重试；原项目资料未删除。";
    airHydrateCurrentWorkspace();renderAiReportMsgs();
    console.warn("恢复AI项目工具失败",e);
  }finally{
    if(context.accepts()){aiReportRestoreLoading=false;airRenderRestoreStatus();}
  }
}

/* 兼容历史存档：旧版本可能只存了参数/测算结果，没有存对应的“下一步”卡片。
   恢复时补齐唯一必要的动作卡，同时删除同类重复卡，避免刷新后倒退或重复执行。 */
function airRepairFlowCards(){
  let repaired=false;
  if(aiReportExtracted){
    ["projectName","location","owner","landNature","desc"].forEach(key=>{
      const normalized=airNullableExtractedText(aiReportExtracted[key]);
      if(normalized!==aiReportExtracted[key]){aiReportExtracted[key]=normalized||"";repaired=true;}
    });
    if(!airMaterialExtractionNeedsRetry(aiReportExtracted)){
      const before=aiReportChat.length;
      aiReportChat=aiReportChat.filter(message=>!/^重新AI提取暂未完成：/.test(String(message&&message.content||"")));
      if(aiReportChat.length!==before)repaired=true;
    }
  }
  if(airInitialMaterialRows().length&&!aiReportChat.some(message=>message.kind==="materialResult")){
    const oldIndex=aiReportChat.findIndex(message=>message.kind==="text"&&/(?:公网DeepSeek已恢复.*保存的\s*\d+\s*份材料|已保存并解析\s*\d+\s*份材料|已解析\s*\d+\s*份材料并形成)/.test(String(message.content||"")));
    const materialResult={id:oldIndex>=0?aiReportChat[oldIndex].id:++aiReportMsgSeq,role:"assistant",kind:"materialResult",content:"",files:airInitialMaterialRows(),extractionStatus:aiReportExtracted.__materialExtractionDegraded?"degraded":"extracted"};
    if(oldIndex>=0)aiReportChat.splice(oldIndex,1,materialResult);
    else {const infoIndex=aiReportChat.findIndex(message=>message.kind==="infoCard");aiReportChat.splice(infoIndex>=0?infoIndex:0,0,materialResult);}
    repaired=true;
  }
  // 兼容旧存档：历史财务结果是普通文本，恢复后升级为带“进入详情”操作的结果卡。
  aiReportChat.forEach(m=>{if(m.kind==="text"&&/^✅ 财务测算完成：/.test(m.content||""))m.kind="calcResult";});
  if(aiReportSiteLocations.length&&!aiReportChat.some(m=>m.kind==="locationResult")){
    const originals=airAnalysisSites(),restored=aiReportSiteLocations.map((site,index)=>Object.assign({},site,{candidateName:site.candidateName||site.name,projectName:site.projectName||originals[index]?.name||site.name,name:originals[index]?.name||site.name}));
    aiReportSiteLocations=restored;project.analysisSites=restored;
    const oldIndex=aiReportChat.findIndex(m=>m.kind==="text"&&/^📍 已完成 \d+ 个点位的位置确认/.test(String(m.content||"")));
    const result={id:oldIndex>=0?aiReportChat[oldIndex].id:++aiReportMsgSeq,role:"assistant",kind:"locationResult",content:"",sites:restored};
    if(oldIndex>=0)aiReportChat.splice(oldIndex,1,result);else{const infoIndex=aiReportChat.findIndex(m=>m.kind==="infoCard");aiReportChat.splice(infoIndex>=0?infoIndex+1:0,0,result);}
    repaired=true;
  }
  const progressIndexes=aiReportChat.map((m,index)=>m.kind==="genProgress"?index:-1).filter(index=>index>=0);
  if(progressIndexes.length>1){const keep=progressIndexes[progressIndexes.length-1];aiReportChat=aiReportChat.filter((m,index)=>m.kind!=="genProgress"||index===keep);repaired=true;}
  const generationCoverage=airReportGenerationStatus();
  if(generationCoverage.complete){
    const before=aiReportChat.length;aiReportChat=aiReportChat.filter(m=>!airIsIncompleteGenerationMessage(m));
    if(aiReportChat.length!==before)repaired=true;
  }else{
    aiReportChat.forEach(m=>{if(airIsIncompleteGenerationMessage(m)&&m.kind!=="generationIncomplete"){m.kind="generationIncomplete";repaired=true;}});
  }
  const dedupe=kind=>{let seen=false;aiReportChat=aiReportChat.filter(m=>m.kind!==kind||(!seen&&(seen=true)));};
  ["infoCard","locationCard","locationResult","confirmCard","genConfirm","deliver"].forEach(dedupe);
  const has=kind=>aiReportChat.some(m=>m.kind===kind);
  if(aiReportExtracted&&!has("infoCard"))aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"infoCard"});
  if(aiReportExtracted&&!aiReportSuggested&&!aiReportLocationConfirmed&&aiReportLocationCandidates.length&&!has("locationCard"))aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"locationCard",query:aiReportExtracted.location||"",candidates:aiReportLocationCandidates});
  if((aiReportSuggested||airGenerationFlowLocked()&&calcParams)&&!has("confirmCard")){aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"confirmCard"});repaired=true;}
  const stage=airCurrentStage();
  if(stage==="calculated"&&!has("genConfirm"))aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"genConfirm"});
  const settledProgress=[...aiReportChat].reverse().find(m=>m.kind==="genProgress");
  if((stage==="delivered"||(generationCoverage.generated>0&&aiReportParamsConfirmed&&aiReportSuggested&&(!settledProgress||settledProgress.active===false)))&&!has("deliver"))aiReportChat.push({id:++aiReportMsgSeq,role:"assistant",kind:"deliver"});
  return repaired;
}
