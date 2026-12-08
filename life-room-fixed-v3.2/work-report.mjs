// The house serves files under its own root; desktop and DSH import this same component.
export function workReportCard(report,doc=document){
  if(!report||typeof report.title!=='string'||!report.title.trim())return null;
  const element=(tag,css,text)=>{
    const node=doc.createElement(tag);
    if(css)node.className=css;
    if(text)node.textContent=text;
    return node;
  };
  const card=element('details','work-report');
  const heading=element('summary','work-report-heading');
  heading.append(element('span','work-report-title',report.title));
  if(typeof report.status==='string'&&report.status.trim())heading.append(element('span','work-report-status',report.status));
  card.append(heading);
  const content=element('div','work-report-content');
  if(typeof report.body==='string'&&report.body.trim())content.append(element('div','work-report-body',report.body));
  if(Array.isArray(report.files)&&report.files.length){
    const files=element('ul','work-report-files');
    files.setAttribute('aria-label','工作文件');
    for(const file of report.files)if(typeof file==='string'&&file.trim())files.append(element('li','',file));
    if(files.children.length)content.append(files);
  }
  card.append(content);
  return card;
}
