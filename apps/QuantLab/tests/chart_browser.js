// Run via playwright-cli run-code --filename tests/chart_browser.js with a loaded chart.
async (page) => {
  await page.setViewportSize({width: 1600, height: 1400});
  const frame = page.frames().find(f => f.parentFrame());
  const chart = frame.locator('#chart[data-ready="true"]');
  await chart.waitFor();
  await page.locator('iframe').scrollIntoViewIfNeeded();
  const checks = [];
  const ensure = (condition, label) => { if (!condition) throw new Error(label); checks.push(label); };
  const settle = () => frame.evaluate(() => new Promise(resolve => setTimeout(resolve, 180)));
  const state = () => chart.evaluate(g => {
    const axes = Object.keys(g.layout).filter(k => /^xaxis\d*$/.test(k));
    const x = g.layout.xaxis.range.map(Date.parse);
    const bars = g.data[0];
    const indices = bars.x.map((d, i) => Date.parse(d) >= x[0] && Date.parse(d) <= x[1] ? i : -1).filter(i => i >= 0);
    return {x, width:x[1]-x[0], y:g.layout.yaxis.range,
      synced:axes.every(a => g.layout[a].range.map(Date.parse).every((v,i) => v === x[i])),
      count:indices.length,
      contained:indices.every(i => bars.low[i] >= g.layout.yaxis.range[0] && bars.high[i] <= g.layout.yaxis.range[1]),
      label:document.querySelector('#window-label').textContent};
  });
  const healthy = async label => {
    await settle();
    const s = await state();
    ensure(s.synced && s.count > 0 && s.contained && s.y[0] >= 0, label);
    return s;
  };
  await frame.locator('#reset-view').click();
  const full = await healthy('完整区间正常');
  await frame.getByRole('button', {name:'近1月',exact:true}).click();
  const month = await healthy('近1月所有面板同步且K线完整可见');
  ensure(month.y[1] - month.y[0] < (full.y[1] - full.y[0]) / 2, '纵轴随近月数据自动收紧');
  const plotPoint = async (xaxis, yaxis, xp=.5, yp=.5) => {
    const box = await chart.boundingBox();
    const p = await chart.evaluate((g,{xaxis,yaxis,xp,yp}) => {
      const x = g._fullLayout[xaxis], y = g._fullLayout[yaxis];
      return {x:x._offset + x._length * xp, y:y._offset + y._length * yp};
    }, {xaxis,yaxis,xp,yp});
    return {x:box.x+p.x,y:box.y+p.y};
  };
  const wheel = async (xaxis,yaxis,delta,repeat) => {
    const p=await plotPoint(xaxis,yaxis);
    await page.mouse.move(p.x,p.y);
    for(let i=0;i<repeat;i++) {await page.mouse.wheel(0,delta); await settle();}
  };
  const horizontalPoint=await plotPoint('xaxis','yaxis');
  await page.mouse.move(horizontalPoint.x,horizontalPoint.y);
  await page.mouse.wheel(-240,0);
  const trackpadLeft=await healthy('触控板横向滚动可以平移日期');
  ensure(trackpadLeft.width===month.width && trackpadLeft.x[0]<month.x[0], '横向滚动平移到较早日期且缩放不变');
  await page.mouse.wheel(240,0);
  const trackpadRight=await healthy('反向触控板滚动可以反向平移');
  ensure(trackpadRight.x[0]>trackpadLeft.x[0] && trackpadRight.width===month.width, '反向平移方向正确且缩放不变');
  await wheel('xaxis','yaxis',-180,5);
  const zoomed=await healthy('连续滚轮放大后无空图和负价格');
  ensure(zoomed.width < month.width && zoomed.width >= 14*86400000, '最小日期跨度生效');
  await wheel('xaxis2','yaxis3',180,4);
  const volume=await healthy('从成交量副图缩放也同步');
  ensure(volume.width > zoomed.width, '副图滚轮确实改变时间跨度');
  const p=await plotPoint('xaxis','yaxis');
  await page.mouse.move(p.x,p.y); await page.mouse.down();
  await page.mouse.move(p.x,p.y+160,{steps:10}); await page.mouse.up();
  const vertical=await healthy('纵向拖动不会拖飞价格和收益轴');
  ensure(Math.abs(vertical.width-volume.width)<1000, '纵向拖动保持日期跨度');
  await frame.locator('#zoom-mode').click();
  const a=await plotPoint('xaxis','yaxis',.2,.3), b=await plotPoint('xaxis','yaxis',.7,.7);
  await page.mouse.move(a.x,a.y); await page.mouse.down();
  await page.mouse.move(b.x,b.y,{steps:10}); await page.mouse.up();
  const selected=await healthy('框选只缩放日期且纵轴自动适配');
  ensure(selected.width<vertical.width, '框选确实缩短日期区间');
  await frame.locator('#pan-mode').click();
  const c=await plotPoint('xaxis','yaxis',.5,.5), d=await plotPoint('xaxis','yaxis',.95,.8);
  await page.mouse.move(c.x,c.y); await page.mouse.down();
  await page.mouse.move(d.x,d.y,{steps:10}); await page.mouse.up();
  const panned=await healthy('斜向平移后各面板保持同步');
  ensure(panned.x[0]>=full.x[0] && panned.x[1]<=full.x[1], '平移限制在行情边界内');
  const center=await plotPoint('xaxis','yaxis');
  await page.mouse.dblclick(center.x,center.y);
  const reset=await healthy('双击恢复完整区间');
  ensure(reset.x.every((v,i)=>v===full.x[i]), '双击重置范围正确');
  await frame.getByRole('button',{name:'近3月',exact:true}).click();
  await healthy('近3月快捷范围正常');
  return {checks, full, month, trackpadRight, trackpadLeft, final:await state()};
}
