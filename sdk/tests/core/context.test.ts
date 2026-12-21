import {describe,it,expect} from 'vitest';
import {CustomizationEngine,ComponentRegistry} from '@visual-customizer/core';
import {createDemoPage,createRegistry,demoSources,builtinManifests} from '@visual-customizer/presets';
describe('explicit non-sensitive context',()=>{
  it('includes current editable column definitions, omits live form values and metric values',()=>{
    const engine=new CustomizationEngine(createDemoPage(),createRegistry(),{dataSources:demoSources});engine.setWidgetState('form-main',{name:'PRIVATE-INPUT'});
    engine.execute({id:'columns-update',pageId:'workspace-demo',baseRevision:0,operations:[{type:'props',id:'table-main',patch:{columns:[{key:'status',label:'最新列标题',visible:true}]}}]});
    const context=engine.getContext();expect(context.nodes.find(n=>n.id==='table-main')?.contextProps?.columns).toEqual([{key:'status',label:'最新列标题',visible:true}]);expect(context.nodes.find(n=>n.id==='metric-main')?.contextProps).toBeUndefined();expect(JSON.stringify(context)).not.toContain('PRIVATE-INPUT');
  });
  it('rejects context fields outside declared schema',()=>{expect(()=>new ComponentRegistry().register({...builtinManifests[0],contextProps:['unknown']})).toThrow();});
});
