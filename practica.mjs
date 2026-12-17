import {readBackup,makeGpsPackage,download} from './archivos.mjs';
import {latestVisible} from './institucional.mjs';
import {mountSurvey} from './visor.mjs';

// Build the practice view from the empty panel before a notebook opens.
// Deliberately no database, campaign or Drive dependency.
export function setupPractice() {
  const $=id=>document.getElementById(id);
  const dialog=$('practice'),status=$('practice-status'),zip=$('practice-zip');
  const panel=$('survey-panel').cloneNode(true);
  for (const el of [panel,...panel.querySelectorAll('[id]')]) el.id=el.id.replace(/^survey-/,'demo-');
  $('practice-view').append(panel);
  $('demo-intro').remove();
  $('demo-only').parentElement.hidden=true;
  $('demo-download').textContent='Descargar totales simulados · CSV';
  const survey=mountSurvey(null,'demo-');
  let records,loading=false;
  async function start() {
    dialog.showModal();
    dialog.scrollTop=0;
    if (loading) return;
    loading=true;
    try {
      status.textContent='Abriendo la práctica…';
      if (!records) {
        const response=await fetch('./recursos/salida-ficticia.json');
        if (!response.ok) throw new Error();
        const rows=await readBackup(await response.blob());
        const stops=rows.filter(r=>r.visit==='V1' && ['habitat','sin_deteccion'].includes(r.kind)).map(r=>({route:r.route,code:r.point}));
        if (stops.length!==6 || new Set(stops.map(s=>s.code)).size!==6) throw new Error();
        survey.plan(stops);
        records=latestVisible(rows,[]);
        survey.update(records,[],null);
      }
      status.textContent='';
      if (dialog.open) {
        panel.open=true;
        zip.hidden=false;
      }
    } catch {
      status.textContent='No se pudo abrir la práctica. Vuelve a cargar la app con conexión y espera a que esté lista sin señal.';
    } finally { loading=false; }
  }
  zip.onclick=async()=>{
    zip.disabled=true;
    try {
      download(await makeGpsPackage(records,'Sendero ficticio'),'PRACTICA-SIMULADA','zip');
    } catch { status.textContent='No se pudo preparar el ZIP de práctica.'; }
    finally { zip.disabled=false; }
  };
  $('try-visor').onclick=$('load-example').onclick=start;
  $('practice-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{panel.open=false;};
}
