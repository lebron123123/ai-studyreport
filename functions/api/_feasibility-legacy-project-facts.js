// Reuse facts saved by the project and map workflow, without querying a provider.
import market from '../../gaibao-section-data-market.js';

const safeText = (value, max = 180) => {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  const placeholder = /^(?:无|暂无|未命名|待[补定查核]|不详|未知|未提供|[-—/]+)$|^[（(【\[]|[\r\n]/;
  return text.length <= max && !placeholder.test(text) ? text : '';
};

export function legacyProjectFacts(project, savedName) {
  const facts = [];
  const name = safeText(savedName);
  if (name && name === safeText(project?.name) && !/^(?:AI可研未命名项目|新建项目|项目)$/.test(name)) {
    facts.push({code:'T001.study_name',value:name,rowKey:'project',source:'项目台账',location:'当前项目登记名称',status:'confirmed'});
  }
  return [...facts,...market.mapFacts(project?.analysisSites)];
}
