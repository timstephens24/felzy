const assert=require('node:assert/strict');
const {initial,move,items,describe}=require('./model');
let state=initial;
for(const [key,expected] of require('./journey.json')) {
  state=move(state,key);
  assert.equal(describe(state),expected);
}
assert.equal(state.options,5);
assert.equal(state.query,'AL');
const empty={...initial,tab:2,zone:'keys',query:'ZZ',letter:6};
assert.equal(items(empty).length,0);
assert.equal(move(empty,'right').zone,'keys');
assert.equal(move({...empty,letter:26},'select').query,'Z');
assert.equal(move({...empty,letter:27},'select').query,'');
assert.equal(move(initial,'left'),initial);
assert.equal(move({...initial,tab:1,library:23},'right').library,23);
const library=move(initial,{tab:1});
assert.equal(describe(move(library,{page:1})),'library-8');
assert.equal(describe(move(library,{page:-1})),'library-0');
const searched=move(move(initial,{tab:2}),{zone:'keys',letter:0});
assert.equal(searched.query,'A');
assert.equal(describe(move(searched,{zone:'results',result:3})),'details-9');
const settings=move(initial,{tab:3});
assert.equal(move(settings,{zone:'settings',setting:2}).options,6);
assert.equal(move(initial,{home:3,zone:'grid'}).layer,1);
console.log('Shared journey, pointer actions and bounds passed');
