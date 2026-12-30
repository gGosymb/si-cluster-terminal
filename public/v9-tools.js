(() => {
  'use strict';
  const zone=document.querySelector('#tools');
  if(!zone||document.getElementById('v9-tools'))return;
  const bar=document.createElement('section');
  bar.id='v9-tools';bar.setAttribute('aria-label','Новые функции Si Cluster v9');
  const label=document.createElement('span');label.className='v9-label';label.textContent='V9 · LAB';
  bar.append(label);
  const items=[
    ['siDiskRecorder','Автозапись','Сохранение биржевой ленты на диск независимо от вкладки'],
    ['siClusterLab','Профиль ΔОИ','Разложение изменения открытого интереса по точным ценам'],
    ['siHistoryQuality','Качество истории','Покрытие, происхождение и известные поля тиков'],
    ['siFinamDiagnostics','Диагностика Finam','Независимая сверка и проверка источников'],
    ['siProfitLocal','Архив ProfitChart','Открытие известного дневного файла из локального архива без ручного выбора']
  ];
  for(const [name,title,help] of items){
    const btn=document.createElement('button');btn.type='button';btn.className='v9-tool';
    btn.textContent=title;btn.title=help;btn.dataset.module=name;
    btn.addEventListener('click',()=>{
      const module=window[name];
      if(typeof module?.open==='function')module.open();
      else if(typeof notify==='function') notify('Модуль недоступен. Перезапустите локальный терминал.');
    });
    bar.append(btn);
  }
  zone.before(bar);
})();