import{t as r}from"./chunk-DarCEgGK.js";import{Ar as de,Bt as Pe,Fa as xa,Ii as o2e,Na as wn,P as Ft$1,Sr as b0,Yt as Qs,Zn as YPe,_ as C$1,_a as te,bt as Lt$1,cr as Zb,ea as qt,g as Bt,it as Is,ki as nL,la as s3,x as Cy}from"./chunk-BzyeDQBp.js";function O(r,e){let t=Math.max(0,Math.min(e,r.length)),n=r.slice(0,t).split(`
`);return{line:n.length,column:n[n.length-1].length+1}}function yt(r,e){let t=0,n=r.length,i=[],o=`value`;function a(){for(;t<n&&(r[t]===` `||r[t]===`	`||r[t]===`
`||r[t]===`\r`);)t++}function s(){if(r[t]!==`"`)return!1;for(t++;t<n;)if(r[t]===`\\`)t+=2;else{if(r[t]===`"`)return t++,!0;t++}return!0}function c(){let l=t;if(r[t]===`-`&&t++,t<n&&r[t]>=`0`&&r[t]<=`9`){for(;t<n&&r[t]>=`0`&&r[t]<=`9`;)t++;if(t<n&&r[t]===`.`)for(t++;t<n&&r[t]>=`0`&&r[t]<=`9`;)t++;if(t<n&&(r[t]===`e`||r[t]===`E`))for(t++,t<n&&(r[t]===`+`||r[t]===`-`)&&t++;t<n&&r[t]>=`0`&&r[t]<=`9`;)t++;return!0}return t=l,!1}function y(){for(let l of[`true`,`false`,`null`])if(r.startsWith(l,t)){let u=r[t+l.length];if(!u||!/[A-Za-z0-9_$]/.test(u))return t+=l.length,!0}return!1}for(;t<n&&(a(),!(t>=n));){let l=t,u=r[t];if(o===`value_or_end`){if(u===`]`&&i[i.length-1]===`[`){t++,i.pop(),o=`after_value`;continue}o=`value`}if(o===`value`)if(u===`{`)t++,i.push(`{`),o=`prop_or_end`;else if(u===`[`)t++,i.push(`[`),o=`value_or_end`;else if(s()||c()||y())o=`after_value`;else return r.startsWith(e,l)?l:-1;else if(o===`prop_or_end`)if(u===`}`)t++,i.pop(),o=`after_value`;else if(s())o=`colon`;else return r.startsWith(e,l)?l:-1;else if(o===`colon`)if(u===`:`)t++,o=`value`;else return r.startsWith(e,l)?l:-1;else if(o===`prop`)if(s())o=`colon`;else return r.startsWith(e,l)?l:-1;else if(o===`after_value`){let $=i[i.length-1];if($===`{`)if(u===`,`)t++,o=`prop`;else if(u===`}`)t++,i.pop(),o=`after_value`;else return r.startsWith(e,l)?l:-1;else if($===`[`)if(u===`,`)t++,o=`value`;else if(u===`]`)t++,i.pop(),o=`after_value`;else return r.startsWith(e,l)?l:-1;else return r.startsWith(e,l)?l:-1}}return-1}function ot(r,e){let t=r.message,n=t.match(/line (\d+) column (\d+)/i);if(n)return{line:parseInt(n[1],10),column:parseInt(n[2],10)};let i=t.match(/at position (\d+)/i);if(i)return O(e,parseInt(i[1],10));let o=t.match(/^Unexpected token (.+?), (\.\.\.)?"([\s\S]+)"(\.\.\.)? is not valid JSON$/);if(o){let a=o[1].replace(/^'|'$/g,``),s=!!o[2],c=o[3],y=!!o[4],l=e;if(s){if(c.startsWith(a,10)){let u=y?l.indexOf(c):l.lastIndexOf(c);if(u!==-1)return O(l,u+10)}return{}}else if(y&&c.length>=10&&c.startsWith(a,c.length-10)){let u=l.indexOf(c);if(u!==-1)return O(l,u+c.length-10)}else{let u=yt(l,a);if(u!==-1)return O(l,u)}}return{}}function f(r){if(r==null)return{success:!1,data:null,error:{message:`Content is null or undefined`}};let e=r.trim();if(e.length===0)return{success:!1,data:null,error:{message:`Content is empty`}};let t=null;if(e.startsWith(`[`)&&e.endsWith(`]`))try{let o=JSON.parse(e);if(Array.isArray(o))return{success:!0,data:o}}catch(o){t=o}else if(e.startsWith(`{`)&&e.endsWith(`}`))try{let o=JSON.parse(e);if(o!==null&&typeof o==`object`&&!Array.isArray(o))return{success:!0,data:[o]}}catch(o){t=o}else if(e.startsWith(`{`)||e.startsWith(`[`))try{JSON.parse(e)}catch(o){t=o}let n=e.split(`
`),i=[];for(let o=0;o<n.length;o++){let a=n[o].trim();a.length>0&&i.push({text:a,originalIndex:o})}if(i.length>0){let o=[],a=!0;for(let s of i){if(!s.text.startsWith(`{`)||!s.text.endsWith(`}`)){a=!1;break}try{let c=JSON.parse(s.text);if(c!==null&&typeof c==`object`&&!Array.isArray(c))o.push(c);else{a=!1;break}}catch(c){if(t=c,t instanceof Error){let y=ot(t,s.text);return{success:!1,data:null,error:{message:t.message,line:s.originalIndex+1,column:y.column,snippet:n[s.originalIndex]}}}a=!1;break}}if(a)return{success:!0,data:o}}if(t instanceof Error){let o=ot(t,r);return{success:!1,data:null,error:{message:t.message,line:o.line,column:o.column,snippet:o.line!==void 0&&o.line>0&&o.line<=n.length?n[o.line-1]:void 0}}}return{success:!1,data:null,error:{message:`Invalid JSON format`}}}function w(r){return r===void 0?``:JSON.stringify(r,null,2)}function Ft(r){return typeof r!=`object`||r===null||Array.isArray(r)?null:r}var M=class r{_chatHistory=Pe([]);_pipelineStatus=Pe(`idle`);_isProgrammaticStreamActive=Pe(!1);_latestLlmLog=Pe(null);_llmHistory=Pe([]);chatHistory=this._chatHistory.asReadonly();pipelineStatus=this._pipelineStatus.asReadonly();isProgrammaticStreamActive=this._isProgrammaticStreamActive.asReadonly();latestLlmLog=this._latestLlmLog.asReadonly();llmHistory=this._llmHistory.asReadonly();setChatHistory(e){this._chatHistory.set(e)}updateChatHistory(e){this._chatHistory.update(e)}setPipelineStatus(e){this._pipelineStatus.set(e)}setProgrammaticStreamActive(e){this._isProgrammaticStreamActive.set(e)}addRawLlmLog(e,t){let n={type:e,timestamp:Date.now(),payload:t};this._latestLlmLog.set(n),this._llmHistory.update(i=>[...i,n].slice(-50))}clearRawLlmHistory(){this._latestLlmLog.set(null),this._llmHistory.set([])}static ɵfac=function(t){return new(t||r)};static ɵprov=te({token:r,factory:r.ɵfac,providedIn:`root`})};var Gt=`CancelError`;var $t=`*You stopped this response.*`;var at=class{async chat(e){return{content:await(await this.chatStream(e)).complete,isComplete:!0}}extractXmlThoughts(e){let t=``;return{cleanText:e.replace(/<(thought|thinking|reasoning)>([\s\S]*?)(?:<\/\1>|$)/gi,(i,o,a)=>(t+=a,``)),totalExtractedThinking:t}}createContentStream(e,t,n){return{[Symbol.asyncIterator](){let i=0;return{async next(){for(;i>=e.length&&!t.isDone&&!t.streamError;)await new Promise((o,a)=>{n.push(()=>{t.streamError?a(t.streamError):o()})});if(i>=e.length&&t.streamError)throw t.streamError;if(i<e.length){let o=e[i];return i++,{value:o,done:!1}}return{value:void 0,done:!0}}}}}}};var it=/```(?:jsonl?|jsonlines|a2ui|html|xml)?\s*([\s\S]*?)\s*```/gi;var st=/<(thought|thinking|reasoning)>([\s\S]*?)(?:<\/\1>|$)/gi;var lt=/\s*●●●\s*$/g;function ct(r){return r.length>0&&r.some(e=>{if(e&&typeof e==`object`&&!Array.isArray(e)){let t=Object.keys(e);return t.includes(`version`)||t.includes(`createSurface`)||t.includes(`updateComponents`)||t.includes(`updateDataModel`)||t.includes(`deleteSurface`)}return!1})}var x=class r{PULSE_INDICATOR=`●●●`;appendPulse(e){return`${e??``} ${this.PULSE_INDICATOR}`}stripPulse(e){return e?(lt.lastIndex=0,e.replace(lt,``).trim()):``}stripThinkingTags(e){return e?(st.lastIndex=0,e.replace(st,``).trim()):``}extractCodeFences(e){if(!e)return{extracted:``,hasFences:!1};it.lastIndex=0;let t=Array.from(e.matchAll(it));return t.length>0?{extracted:t.map(n=>n[1].trim()).join(`
`),hasFences:!0}:{extracted:e.trim(),hasFences:!1}}cleanPayload(e){if(!e)return``;let t=this.stripPulse(e);if(t=this.stripThinkingTags(t),t=this.extractCodeFences(t).extracted,!t.startsWith(`{`)&&!t.startsWith(`[`)){let i=Array.from(t.matchAll(/[\{\[]/g));for(let o of i)if(o.index!==void 0&&o.index>=0){let a=t.substring(o.index).trim();if(a.startsWith(`{`)&&a.includes(`"version"`)||a.startsWith(`[`)&&/^\[\s*[\{\"]/.test(a)&&(a.includes(`"version"`)||a.includes(`"createSurface"`)||a.includes(`"updateComponents"`))){t=a;break}let s=f(a);if(s.success&&ct(s.data)){t=a;break}}}return t.trim()}isLayoutSnapshot(e){if(!e)return!1;let t=this.cleanPayload(e);if(t.startsWith(`{"version"`)||t.startsWith(`{`)&&t.includes(`"version"`)||t.startsWith(`[`)&&(t.includes(`"version"`)||t.includes(`"createSurface"`)||t.includes(`"updateComponents"`)))return!0;let n=f(t);return n.success&&ct(n.data)}isUserLayoutSnapshot(e){if(!e||e.role!==`user`||e.promptId||e.attachments?.length||e.componentComments?.length)return!1;if(e.isSnapshot!==void 0)return e.isSnapshot;let t=typeof e.content==`string`?e.content.trim():``;return(t.startsWith(`[`)||t.startsWith(`{`))&&this.isLayoutSnapshot(t)}static ɵfac=function(t){return new(t||r)};static ɵprov=te({token:r,factory:r.ɵfac,providedIn:`root`})};var h=`https://a2ui.org/specification/v0_9/basic_catalog.json`;var v=`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`;var R=`[
  {
    "version": "v0.9",
    "createSurface": {
      "surfaceId": "sample-surface",
      "catalogId": "https://a2ui.org/specification/v0_9/basic_catalog.json",
      "sendDataModel": true
    }
  },
  {
    "version": "v0.9",
    "updateComponents": {
      "surfaceId": "sample-surface",
      "components": [
        {
          "id": "root",
          "component": "Column",
          "children": ["title", "location_input", "pickup_input", "dropoff_input", "book_button"],
          "justify": "start",
          "align": "stretch"
        },
        {
          "id": "title",
          "component": "Text",
          "text": "Book a Car",
          "variant": "h1"
        },
        {
          "id": "location_input",
          "component": "TextField",
          "label": "Pick-up Location",
          "value": {
            "path": "/booking/location"
          },
          "variant": "shortText"
        },
        {
          "id": "pickup_input",
          "component": "DateTimeInput",
          "label": "Pick-up Date",
          "value": {
            "path": "/booking/pickupDate"
          },
          "enableDate": true,
          "enableTime": false
        },
        {
          "id": "dropoff_input",
          "component": "DateTimeInput",
          "label": "Drop-off Date",
          "value": {
            "path": "/booking/dropoffDate"
          },
          "enableDate": true,
          "enableTime": false
        },
        {
          "id": "book_button",
          "component": "Button",
          "child": "book_button_text",
          "variant": "primary",
          "action": {
            "event": {
              "name": "searchCars",
              "context": {
                "location": {
                  "path": "/booking/location"
                },
                "pickupDate": {
                  "path": "/booking/pickupDate"
                },
                "dropoffDate": {
                  "path": "/booking/dropoffDate"
                }
              }
            }
          }
        },
        {
          "id": "book_button_text",
          "component": "Text",
          "text": "Search Cars",
          "variant": "body"
        }
      ]
    }
  },
  {
    "version": "v0.9",
    "updateDataModel": {
      "surfaceId": "sample-surface",
      "path": "/booking",
      "value": {
        "location": "",
        "pickupDate": "",
        "dropoffDate": ""
      }
    }
  }
]`.trim()+`
`;var _=`[
  {
    "version": "1.0",
    "createSurface": {
      "surfaceId": "sample-surface",
      "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      "components": [
        {
          "id": "root",
          "component": "Column",
          "children": ["title", "location_input", "pickup_input", "dropoff_input", "book_button"],
          "justify": "start",
          "align": "stretch"
        },
        {
          "id": "title",
          "component": "Text",
          "text": "# Book a Car"
        },
        {
          "id": "location_input",
          "component": "TextField",
          "label": "Pick-up Location",
          "value": {
            "@path": "/booking/location"
          },
          "variant": "shortText"
        },
        {
          "id": "pickup_input",
          "component": "DateTimeInput",
          "label": "Pick-up Date",
          "value": {
            "@path": "/booking/pickupDate"
          },
          "enableDate": true,
          "enableTime": false
        },
        {
          "id": "dropoff_input",
          "component": "DateTimeInput",
          "label": "Drop-off Date",
          "value": {
            "@path": "/booking/dropoffDate"
          },
          "enableDate": true,
          "enableTime": false
        },
        {
          "id": "book_button",
          "component": "Button",
          "child": "book_button_text",
          "variant": "primary",
          "action": {
            "event": {
              "name": "searchCars",
              "context": {
                "location": {
                  "@path": "/booking/location"
                },
                "pickupDate": {
                  "@path": "/booking/pickupDate"
                },
                "dropoffDate": {
                  "@path": "/booking/dropoffDate"
                }
              }
            }
          }
        },
        {
          "id": "book_button_text",
          "component": "Text",
          "text": "Search Cars"
        }
      ],
      "dataModel": {
        "booking": {
          "location": "",
          "pickupDate": "",
          "dropoffDate": ""
        }
      }
    }
  }
]`.trim()+`
`;function ut(r){let e=r.trim();if(!e)return!1;if(e===R.trim()||e===_.trim())return!0;let t=f(e);if(!t.success)return!1;let n=JSON.stringify(t.data),i=f(R);if(i.success&&JSON.stringify(i.data)===n)return!0;let o=f(_);return!!(o.success&&JSON.stringify(o.data)===n)}function ft(r){let e=r.trim();if(!e)return!1;let t=f(e);if(!t.success||t.data.length!==1)return!1;let n=t.data[0];if(!n||typeof n!=`object`||Array.isArray(n))return!1;let o=n.createSurface;if(!o||typeof o!=`object`||Array.isArray(o))return!1;let a=o;return!(typeof a.surfaceId!=`string`||Array.isArray(a.components)&&a.components.length>0||a.dataModel&&typeof a.dataModel==`object`&&Object.keys(a.dataModel).length>0)}var vt=/"version"\s*:\s*"v?1\.0"/i;var St=/"version"\s*:\s*"v?0\.9"/i;function dt(r){return vt.test(r)?`v1.0`:St.test(r)?`v0.9`:null}var Rt=`registerMockRules`;var _t=`mockRulesConfig`;var C=`updateComponents`;var j=`components`;var At=`rules`;var kt=`id`;var Dt=`children`;var pt=`mock_rules_container`;var bt=64;var It=1e4;var P=class r$1{version=`v0.9`;getStarterDraft(e){return R}getBlankDraft(e,t=`sample-surface`){return w([{version:`v0.9`,createSurface:{surfaceId:t,catalogId:e||h,sendDataModel:!0}}])}isStarterDraft(e){let t=e.trim();if(!t)return!1;if(t===R.trim())return!0;let n=f(t);if(!n.success)return!1;let i=f(R);return i.success?JSON.stringify(n.data)===JSON.stringify(i.data):!1}isBlankDraft(e){let t=e.trim();if(!t)return!1;let n=f(t);if(!n.success||n.data.length!==1)return!1;let i=n.data[0];if(!i||typeof i!=`object`||Array.isArray(i))return!1;let o=i;if(o.version!==`v0.9`&&o.version!==`0.9`)return!1;let a=o.createSurface;if(!a||typeof a!=`object`||Array.isArray(a))return!1;let s=a;return!(typeof s.surfaceId!=`string`||`components`in s||`dataModel`in s)}sanitizeLayout(e){return H(e,t=>this.sanitizeBlock(t))}sanitizeBlock(e){if(Et(e))return null;let t={};for(let[n,i]of Object.entries(e))T(n)||(t[n]=YPe(i));if(t[C]&&typeof t[C]==`object`&&!Array.isArray(t[C])){let n=r({},t[C]);if(Array.isArray(n[j]))n[j]=n[j].filter(o=>o!==null&&typeof o==`object`&&!Array.isArray(o)?o[kt]!==pt:!0).map(o=>U(o));t[C]=n}return Object.keys(t).length===0?null:t}static ɵfac=function(t){return new(t||r$1)};static ɵprov=te({token:r$1,factory:r$1.ɵfac,providedIn:`root`})};function Et(r){if(!r||typeof r!=`object`||Array.isArray(r))return!1;let e=r;return Object.hasOwn(e,Rt)||Object.hasOwn(e,_t)}function T(r){return r===`__proto__`||r===`constructor`||r===`prototype`}function U(r,e=bt){return W(r,e,new WeakSet,{remaining:It})}function W(r,e,t,n){if(r===null||typeof r!=`object`)return r;if(e<=0||n.remaining<=0||t.has(r))return Array.isArray(r)?[]:{};n.remaining--,t.add(r);try{if(Array.isArray(r))return r.map(o=>W(o,e-1,t,n));let i={};for(let[o,a]of Object.entries(r)){if(T(o)||o===At||/^mock/i.test(o))continue;let s=W(a,e-1,t,n);i[o]=o===Dt&&Array.isArray(s)?s.filter(c=>c!==pt):s}return i}finally{t.delete(r)}}var Ct=new P;function H(r,e){let t=r.trim();if(!t)return``;let n=f(t);if(!n.success)return``;let i=e??(a=>Ct.sanitizeBlock(a)),o=n.data.map(a=>a&&typeof a==`object`&&!Array.isArray(a)?i(a):YPe(a)).filter(a=>a!==null);return o.length>0?JSON.stringify(o):``}var Pt=`registerMockRules`;var Lt=`mockRulesConfig`;var D=`createSurface`;var L=`updateComponents`;var S=`components`;var G=`dataModel`;var Ot=`id`;var wt=`mock_rules_container`;var V=class r$2{version=`v1.0`;getStarterDraft(e){return _}getBlankDraft(e,t=`sample-surface`){return w([{version:`1.0`,createSurface:{surfaceId:t,catalogId:e||v}}])}isStarterDraft(e){let t=e.trim();if(!t)return!1;if(t===_.trim())return!0;let n=f(t);if(!n.success)return!1;let i=f(_);if(!i.success)return!1;let o=a=>a.map(s=>{if(s&&typeof s==`object`&&!Array.isArray(s)){let c=r({},s);return(c.version===`v1.0`||c.version===`1.0`)&&(c.version=`1.0`),c}return s});return JSON.stringify(o(n.data))===JSON.stringify(o(i.data))}isBlankDraft(e){let t=e.trim();if(!t)return!1;let n=f(t);if(!n.success||n.data.length!==1)return!1;let i=n.data[0];if(!i||typeof i!=`object`||Array.isArray(i))return!1;let o=i;if(o.version!==`v1.0`&&o.version!==`1.0`)return!1;let a=o[D];if(!a||typeof a!=`object`||Array.isArray(a))return!1;let s=a;return!(typeof s.surfaceId!=`string`||Array.isArray(s[S])&&s[S].length>0||s[G]&&typeof s[G]==`object`&&Object.keys(s[G]).length>0)}sanitizeLayout(e){return H(e,t=>this.sanitizeBlock(t))}sanitizeBlock(e){if(e[Pt]||e[Lt])return null;let t={};for(let[n,i]of Object.entries(e))T(n)||(t[n]=YPe(i));if(t[D]&&typeof t[D]==`object`&&!Array.isArray(t[D])){let n=r({},t[D]);Array.isArray(n[S])&&(n[S]=this.sanitizeComponentsList(n[S])),t[D]=n}if(t[L]&&typeof t[L]==`object`&&!Array.isArray(t[L])){let n=r({},t[L]);Array.isArray(n[S])&&(n[S]=this.sanitizeComponentsList(n[S])),t[L]=n}return Object.keys(t).length===0?null:t}sanitizeComponentsList(e){return e.filter(n=>n!==null&&typeof n==`object`&&!Array.isArray(n)?n[Ot]!==wt:!0).map(n=>U(n))}static ɵfac=function(t){return new(t||r$2)};static ɵprov=te({token:r$2,factory:r$2.ɵfac,providedIn:`root`})};var gt=class r{destroyRef=C$1(Lt$1);chatState=C$1(M);chatCleaner=C$1(x);catalogManagement=C$1(s3);startupConfigState=C$1(Cy);logger=C$1(wn).withTag(`[StateSync]`);v09Strategy=C$1(P);v10Strategy=C$1(V);previousCatalogId=null;isDraftEdited=!1;lastSynchronizedLayout=null;lastSamplePayload=null;_activeDraft=Pe(``);activeDraft=this._activeDraft.asReadonly();sessionResetNonce=Pe(0);userDraftInput$=new de;cancelPendingDraftSync$=new de;constructor(){let e=this.catalogManagement.activeCatalog();o2e(this.catalogManagement.activeCatalog).pipe(b0(this.destroyRef)).subscribe(n=>{let i=e!==null&&n===null;e=n,(n||i)&&this.syncCatalogDraft()}),o2e(this.catalogManagement.activeProtocolVersion).pipe(b0(this.destroyRef)).subscribe(n=>{this.handleProtocolVersionChange(n)}),o2e(this.catalogManagement.hasReceivedCatalogResponse).pipe(Ft$1(n=>n),b0(this.destroyRef)).subscribe(()=>{this.syncCatalogDraft()}),(this.startupConfigState.sharedA2uiPayload?o2e(this.startupConfigState.sharedA2uiPayload):qt(null)).pipe(Ft$1(n=>!!n),b0(this.destroyRef)).subscribe(n=>{this.injectExternalDraft(n)}),this.userDraftInput$.pipe(Zb(n=>xa(300).pipe(Bt(()=>n),Is(this.cancelPendingDraftSync$))),b0(this.destroyRef)).subscribe(n=>{this.chatState.isProgrammaticStreamActive()||this.syncLayoutToHistory(n)})}updateDraft(e){this.isDraftEdited=!0,this._activeDraft.set(e),this.userDraftInput$.next(e)}injectExternalDraft(e){this.isDraftEdited=!0,this._activeDraft.set(e),this.userDraftInput$.next(e)}syncActiveDraftToHistory(){this.syncLayoutToHistory(this._activeDraft())}hasEditedDraft(){return this.isDraftEdited}hydrateActiveDraft(){return this._activeDraft()}commitLayoutFromLlm(e){this.cancelPendingDraftSync$.next(),this.isDraftEdited=!0,this.lastSynchronizedLayout=this.sanitizeLayout(e)||null,this._activeDraft.set(e)}flushDraft(){this.cancelPendingDraftSync$.next(),this.isDraftEdited=!1,this.lastSynchronizedLayout=null,this.lastSamplePayload=null,this.previousCatalogId=null;let e=this.catalogManagement.activeCatalog(),t=e&&Qs(e)||``;!this.startupConfigState.activeRenderer()?.samplePayload&&!t&&(t=this.catalogManagement.activeProtocolVersion()===`v1.0`?v:h),this.applyInitialDraft(t,!1)}resetToBlankDraft(){this.cancelPendingDraftSync$.next();let e=this.catalogManagement.activeCatalog(),t=this.catalogManagement.activeProtocolVersion(),n=t===`v1.0`?v:h,i=e&&Qs(e)||n;this.isDraftEdited=!1,this.lastSynchronizedLayout=null,this.lastSamplePayload=null,this.previousCatalogId=i;let a=this.getStrategy(t).getBlankDraft(i);this._activeDraft.set(a),this.sessionResetNonce.update(s=>s+1),this.syncLayoutToHistory(a)}syncCatalogDraft(){let e=this.catalogManagement.activeCatalog();if(e){let t=Qs(e)||``,n=this.previousCatalogId===null,i=this.previousCatalogId!==null&&this.previousCatalogId!==t;(n||i)&&!this.isDraftEdited&&this.applyInitialDraft(t),this.previousCatalogId=t}else this.previousCatalogId=null;this.catalogManagement.hasReceivedCatalogResponse()&&this.handleProtocolVersionChange(this.catalogManagement.activeProtocolVersion())}applyInitialDraft(e,t=!0){let n=this.getInitialDraft(e);this._activeDraft.set(n),(n||t)&&this.userDraftInput$.next(n)}handleProtocolVersionChange(e){if(!this.catalogManagement.hasReceivedCatalogResponse()||this.isDraftEdited)return;let t=this._activeDraft(),n=this.getStrategy(e),i=this.catalogManagement.activeCatalog(),o=i&&Qs(i)||``;o===h&&e===`v1.0`?o=v:o===v&&e===`v0.9`&&(o=h);let a=this.startupConfigState.activeRenderer()?.samplePayload;if(this.lastSamplePayload!==null&&t===this.lastSamplePayload){a!==t&&this.applyInitialDraft(o);return}if(t===``&&a){this.applyInitialDraft(o);return}if(ut(t)){let s=n.getStarterDraft(o);s!==t&&(this._activeDraft.set(s),this.userDraftInput$.next(s))}else if(ft(t)){let s=n.getBlankDraft(o||void 0);s!==t&&(this._activeDraft.set(s),this.userDraftInput$.next(s))}}getStrategy(e){return(e??this.catalogManagement.activeProtocolVersion())===`v1.0`?this.v10Strategy:this.v09Strategy}getInitialDraft(e){let t=this.startupConfigState.activeRenderer();if(t?.samplePayload)return this.lastSamplePayload=t.samplePayload,t.samplePayload;if(this.lastSamplePayload=null,!e)return``;let n=this.catalogManagement.activeProtocolVersion(),i=this.getStrategy(n);return e===h||e===v||e===`https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json`?i.getStarterDraft(e):i.getBlankDraft(e)}syncLayoutToHistory(e){if(e!==this._activeDraft())return;let t=this.sanitizeLayout(e);if(!t)return;let n=this.chatState.chatHistory();if(n.length>0&&t===this.lastSynchronizedLayout)return;if(this.lastSynchronizedLayout=t,n.length===0){this.chatState.setChatHistory([{role:`user`,content:t,isSnapshot:!0}]);return}let i=n[n.length-1];if(this.chatCleaner.isUserLayoutSnapshot(i)){let a=[...n];a[a.length-1]={role:`user`,content:t,isSnapshot:!0},this.chatState.setChatHistory(a)}else this.chatState.updateChatHistory(a=>[...a,{role:`user`,content:t,isSnapshot:!0}])}sanitizeLayout(e){let t=e.trim();if(!t)return``;let n=f(t);if(n.success?nL(n.data)===`v1.0`:dt(t)===`v1.0`){let a=this.v10Strategy.sanitizeLayout(t);return a||this.logger.warn(`Discarding malformed layout JSON during sanitization: not a valid JSON array`),a}let o=this.getStrategy().sanitizeLayout(t);return o||this.logger.warn(`Discarding malformed layout JSON during sanitization: not a valid JSON array`),o}static ɵfac=function(t){return new(t||r)};static ɵprov=te({token:r,factory:r.ɵfac,providedIn:`root`})};function Mt(r){if(typeof r.version!=`string`)return null;let e=r.version.trim();return e.length>0?e:null}function mt(r,e){if(!Array.isArray(r)||r.length===0)return{status:`indeterminate`};let t=null,n=null;for(let i of r){if(!i||typeof i!=`object`||Array.isArray(i))continue;let o=i,a=Nt(o);if(!a)continue;let s=Mt(o);if(e)return{status:`detected`,version:a,anchor:s};if(t===null)t=a,n=s;else if(a!==t)return{status:`mixed`,anchor:s??n}}return t===null?{status:`indeterminate`}:{status:`detected`,version:t,anchor:n}}function Ne(r){return mt(r,!1)}function xe(r){let e=mt(r,!0);return e.status===`detected`?e.version:null}function Nt(r){if(typeof r.version==`string`){let t=r.version.trim();if(t===`v1.0`||t===`1.0`)return`v1.0`;if(t===`v0.9`||t===`0.9`)return`v0.9`}if(r.callRendererFunction!==void 0||r.agentFunctionResponse!==void 0||r.callAgentFunctionResponse!==void 0)return`v1.0`;if(r.createSurface&&typeof r.createSurface==`object`&&!Array.isArray(r.createSurface)){let t=r.createSurface;if(typeof t.catalogId==`string`&&(t.catalogId.includes(`v1_0`)||t.catalogId.includes(`v1.0`))||Array.isArray(t.components)&&t.components.length>0||t.dataModel&&typeof t.dataModel==`object`&&!Array.isArray(t.dataModel)&&Object.keys(t.dataModel).length>0)return`v1.0`;if(t.theme!==void 0)return`v0.9`}return F(r)||(r.beginRendering!==void 0?`v0.9`:null)}var xt=64;var Tt=1e4;function F(r,e=xt,t=new WeakSet,n={remaining:Tt}){if(!r||typeof r!=`object`||e<=0||n.remaining<=0||t.has(r))return null;n.remaining--,t.add(r);try{if(Array.isArray(r)){for(let o of r){let a=F(o,e-1,t,n);if(a)return a}return null}let i=r;if(`@path`in i||`@call`in i)return`v1.0`;if(typeof i.path==`string`&&Object.keys(i).length===1||typeof i.call==`string`&&`returnType`in i)return`v0.9`;for(let[o,a]of Object.entries(i)){if(o===`__proto__`||o===`constructor`||o===`prototype`||o===`dataModel`)continue;if(o===`updateDataModel`&&a&&typeof a==`object`&&!Array.isArray(a)){if(t.has(a)||n.remaining<=0||e-1<=0)continue;n.remaining--,t.add(a);try{let c=a;for(let[y,l]of Object.entries(c))if(y!==`value`){let u=F(l,e-2,t,n);if(u)return u}}finally{t.delete(a)}continue}let s=F(a,e-1,t,n);if(s)return s}return null}finally{t.delete(r)}}function Be(r,e){return{version:`1.0`,agentFunctionResponse:`error`in e?{functionCallId:r,error:e.error}:{functionCallId:r,value:e.value}}}function B(r){return r!==null&&typeof r==`object`&&!Array.isArray(r)}function A(r,e){let t=r[e];return delete r[e],t}function ze(r$3){let e=r({},r$3);if(`callAgentFunctionResponse`in e){let t=A(e,`callAgentFunctionResponse`);e.agentFunctionResponse===void 0&&t!==void 0&&(e.agentFunctionResponse=t)}if(B(e.agentFunctionResponse)){let t=e.agentFunctionResponse;if(`result`in t){let n=r({},t),i=A(n,`result`);n.value===void 0&&n.error===void 0&&(n.value=i),e.agentFunctionResponse=n}}if(B(e.callRendererFunction)){let t=e.callRendererFunction;if(t.call!==void 0&&!B(t.callFunction)){let n=r({},t),i=A(n,`call`),o=A(n,`args`),a=A(n,`catalogId`),s={"@call":String(i)};o!==void 0&&(s.args=o),a!==void 0&&(s.catalogId=a),n.callFunction=s,e.callRendererFunction=n}else if(B(t.callFunction)){let n=r({},t),i=A(n,`catalogId`),o=r({},t.callFunction);o.call!==void 0&&!o[`@call`]&&(o[`@call`]=String(A(o,`call`))),i!==void 0&&o.catalogId===void 0&&(o.catalogId=i),n.callFunction=o,e.callRendererFunction=n}}return e}var Vt=(t=>(t.ORIGIN=`origin`,t.THEME=`theme`,t))(Vt||{});export{x as _,Gt as a,U as c,dt as d,f,w as g,ot as h,Ft as i,Vt as l,gt as m,Be as n,M as o,ft as p,Et as r,Ne as s,$t as t,at as u,xe as v,ze as y};