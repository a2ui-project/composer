import{t as r}from"./chunk-DarCEgGK.js";import{$i as qt,Bt as Lt$1,C,Di as n3,E as Cy,J as Ft,Yn as XF,_ as B0,an as QHe,bt as Is,dr as Zb,gt as Ia,ir as Ys,ka as wn,kr as de,ma as te,nn as Pe$1,x as Bt}from"./chunk-C51AzKIa.js";function T(o,e){let t=Math.max(0,Math.min(e,o.length)),n=o.slice(0,t).split(`
`);return{line:n.length,column:n[n.length-1].length+1}}function ht(o,e){let t=0,n=o.length,a=[],r=`value`;function s(){for(;t<n&&(o[t]===` `||o[t]===`	`||o[t]===`
`||o[t]===`\r`);)t++}function i(){if(o[t]!==`"`)return!1;for(t++;t<n;)if(o[t]===`\\`)t+=2;else{if(o[t]===`"`)return t++,!0;t++}return!0}function c(){let l=t;if(o[t]===`-`&&t++,t<n&&o[t]>=`0`&&o[t]<=`9`){for(;t<n&&o[t]>=`0`&&o[t]<=`9`;)t++;if(t<n&&o[t]===`.`)for(t++;t<n&&o[t]>=`0`&&o[t]<=`9`;)t++;if(t<n&&(o[t]===`e`||o[t]===`E`))for(t++,t<n&&(o[t]===`+`||o[t]===`-`)&&t++;t<n&&o[t]>=`0`&&o[t]<=`9`;)t++;return!0}return t=l,!1}function k(){for(let l of[`true`,`false`,`null`])if(o.startsWith(l,t)){let u=o[t+l.length];if(!u||!/[A-Za-z0-9_$]/.test(u))return t+=l.length,!0}return!1}for(;t<n&&(s(),!(t>=n));){let l=t,u=o[t];if(r===`value_or_end`){if(u===`]`&&a[a.length-1]===`[`){t++,a.pop(),r=`after_value`;continue}r=`value`}if(r===`value`)if(u===`{`)t++,a.push(`{`),r=`prop_or_end`;else if(u===`[`)t++,a.push(`[`),r=`value_or_end`;else if(i()||c()||k())r=`after_value`;else return o.startsWith(e,l)?l:-1;else if(r===`prop_or_end`)if(u===`}`)t++,a.pop(),r=`after_value`;else if(i())r=`colon`;else return o.startsWith(e,l)?l:-1;else if(r===`colon`)if(u===`:`)t++,r=`value`;else return o.startsWith(e,l)?l:-1;else if(r===`prop`)if(i())r=`colon`;else return o.startsWith(e,l)?l:-1;else if(r===`after_value`){let K=a[a.length-1];if(K===`{`)if(u===`,`)t++,r=`prop`;else if(u===`}`)t++,a.pop(),r=`after_value`;else return o.startsWith(e,l)?l:-1;else if(K===`[`)if(u===`,`)t++,r=`value`;else if(u===`]`)t++,a.pop(),r=`after_value`;else return o.startsWith(e,l)?l:-1;else return o.startsWith(e,l)?l:-1}}return-1}function at(o,e){let t=o.message,n=t.match(/line (\d+) column (\d+)/i);if(n)return{line:parseInt(n[1],10),column:parseInt(n[2],10)};let a=t.match(/at position (\d+)/i);if(a)return T(e,parseInt(a[1],10));let r=t.match(/^Unexpected token (.+?), (\.\.\.)?"([\s\S]+)"(\.\.\.)? is not valid JSON$/);if(r){let s=r[1].replace(/^'|'$/g,``),i=!!r[2],c=r[3],k=!!r[4],l=e;if(i){if(c.startsWith(s,10)){let u=k?l.indexOf(c):l.lastIndexOf(c);if(u!==-1)return T(l,u+10)}return{}}else if(k&&c.length>=10&&c.startsWith(s,c.length-10)){let u=l.indexOf(c);if(u!==-1)return T(l,u+c.length-10)}else{let u=ht(l,s);if(u!==-1)return T(l,u)}}return{}}function f(o){if(o==null)return{success:!1,data:null,error:{message:`Content is null or undefined`}};let e=o.trim();if(e.length===0)return{success:!1,data:null,error:{message:`Content is empty`}};let t=null;if(e.startsWith(`[`)&&e.endsWith(`]`))try{let r=JSON.parse(e);if(Array.isArray(r))return{success:!0,data:r}}catch(r){t=r}else if(e.startsWith(`{`)&&e.endsWith(`}`))try{let r=JSON.parse(e);if(r!==null&&typeof r==`object`&&!Array.isArray(r))return{success:!0,data:[r]}}catch(r){t=r}else if(e.startsWith(`{`)||e.startsWith(`[`))try{JSON.parse(e)}catch(r){t=r}let n=e.split(`
`),a=[];for(let r=0;r<n.length;r++){let s=n[r].trim();s.length>0&&a.push({text:s,originalIndex:r})}if(a.length>0){let r=[],s=!0;for(let i of a){if(!i.text.startsWith(`{`)||!i.text.endsWith(`}`)){s=!1;break}try{let c=JSON.parse(i.text);if(c!==null&&typeof c==`object`&&!Array.isArray(c))r.push(c);else{s=!1;break}}catch(c){if(t=c,t instanceof Error){let k=at(t,i.text);return{success:!1,data:null,error:{message:t.message,line:i.originalIndex+1,column:k.column,snippet:n[i.originalIndex]}}}s=!1;break}}if(s)return{success:!0,data:r}}if(t instanceof Error){let r=at(t,o);return{success:!1,data:null,error:{message:t.message,line:r.line,column:r.column,snippet:r.line!==void 0&&r.line>0&&r.line<=n.length?n[r.line-1]:void 0}}}return{success:!1,data:null,error:{message:`Invalid JSON format`}}}function V(o){return o===void 0?``:JSON.stringify(o,null,2)}function Mt(o){return typeof o!=`object`||o===null||Array.isArray(o)?null:o}var F=class o{_chatHistory=Pe$1([]);_pipelineStatus=Pe$1(`idle`);_isProgrammaticStreamActive=Pe$1(!1);_latestLlmLog=Pe$1(null);_llmHistory=Pe$1([]);chatHistory=this._chatHistory.asReadonly();pipelineStatus=this._pipelineStatus.asReadonly();isProgrammaticStreamActive=this._isProgrammaticStreamActive.asReadonly();latestLlmLog=this._latestLlmLog.asReadonly();llmHistory=this._llmHistory.asReadonly();setChatHistory(e){this._chatHistory.set(e)}updateChatHistory(e){this._chatHistory.update(e)}setPipelineStatus(e){this._pipelineStatus.set(e)}setProgrammaticStreamActive(e){this._isProgrammaticStreamActive.set(e)}addRawLlmLog(e,t){let n={type:e,timestamp:Date.now(),payload:t};this._latestLlmLog.set(n),this._llmHistory.update(a=>[...a,n].slice(-50))}clearRawLlmHistory(){this._latestLlmLog.set(null),this._llmHistory.set([])}static ɵfac=function(t){return new(t||o)};static ɵprov=te({token:o,factory:o.ɵfac,providedIn:`root`})};var Jt=`CancelError`;var Ut=`*You stopped this response.*`;var st=class{async chat(e){return{content:await(await this.chatStream(e)).complete,isComplete:!0}}extractXmlThoughts(e){let t=``;return{cleanText:e.replace(/<(thought|thinking|reasoning)>([\s\S]*?)(?:<\/\1>|$)/gi,(a,r,s)=>(t+=s,``)),totalExtractedThinking:t}}createContentStream(e,t,n){return{[Symbol.asyncIterator](){let a=0;return{async next(){for(;a>=e.length&&!t.isDone&&!t.streamError;)await new Promise((r,s)=>{n.push(()=>{t.streamError?s(t.streamError):r()})});if(a>=e.length&&t.streamError)throw t.streamError;if(a<e.length){let r=e[a];return a++,{value:r,done:!1}}return{value:void 0,done:!0}}}}}}};var it=/```(?:jsonl?|jsonlines|a2ui|html|xml)?\s*([\s\S]*?)\s*```/gi;var lt=/<(thought|thinking|reasoning)>([\s\S]*?)(?:<\/\1>|$)/gi;var ct=/\s*●●●\s*$/g;function ut(o){return o.length>0&&o.some(e=>{if(e&&typeof e==`object`&&!Array.isArray(e)){let t=Object.keys(e);return t.includes(`version`)||t.includes(`createSurface`)||t.includes(`updateComponents`)||t.includes(`updateDataModel`)||t.includes(`deleteSurface`)}return!1})}var B=class o{PULSE_INDICATOR=`●●●`;appendPulse(e){return`${e??``} ${this.PULSE_INDICATOR}`}stripPulse(e){return e?(ct.lastIndex=0,e.replace(ct,``).trim()):``}stripThinkingTags(e){return e?(lt.lastIndex=0,e.replace(lt,``).trim()):``}extractCodeFences(e){if(!e)return{extracted:``,hasFences:!1};it.lastIndex=0;let t=Array.from(e.matchAll(it));return t.length>0?{extracted:t.map(n=>n[1].trim()).join(`
`),hasFences:!0}:{extracted:e.trim(),hasFences:!1}}cleanPayload(e){if(!e)return``;let t=this.stripPulse(e);if(t=this.stripThinkingTags(t),t=this.extractCodeFences(t).extracted,!t.startsWith(`{`)&&!t.startsWith(`[`)){let a=Array.from(t.matchAll(/[\{\[]/g));for(let r of a)if(r.index!==void 0&&r.index>=0){let s=t.substring(r.index).trim();if(s.startsWith(`{`)&&s.includes(`"version"`)||s.startsWith(`[`)&&/^\[\s*[\{\"]/.test(s)&&(s.includes(`"version"`)||s.includes(`"createSurface"`)||s.includes(`"updateComponents"`))){t=s;break}let i=f(s);if(i.success&&ut(i.data)){t=s;break}}}return t.trim()}isLayoutSnapshot(e){if(!e)return!1;let t=this.cleanPayload(e);if(t.startsWith(`{"version"`)||t.startsWith(`{`)&&t.includes(`"version"`)||t.startsWith(`[`)&&(t.includes(`"version"`)||t.includes(`"createSurface"`)||t.includes(`"updateComponents"`)))return!0;let n=f(t);return n.success&&ut(n.data)}isUserLayoutSnapshot(e){if(!e||e.role!==`user`||e.promptId||e.attachments?.length)return!1;if(e.isSnapshot!==void 0)return e.isSnapshot;let t=typeof e.content==`string`?e.content.trim():``;return(t.startsWith(`[`)||t.startsWith(`{`))&&this.isLayoutSnapshot(t)}static ɵfac=function(t){return new(t||o)};static ɵprov=te({token:o,factory:o.ɵfac,providedIn:`root`})};var v=`https://a2ui.org/specification/v0_9/basic_catalog.json`;var S=`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`;var A=`[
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
`;function ft(o){let e=o.trim();if(!e)return!1;if(e===A.trim()||e===_.trim())return!0;let t=f(e);if(!t.success)return!1;let n=JSON.stringify(t.data),a=f(A);if(a.success&&JSON.stringify(a.data)===n)return!0;let r=f(_);return!!(r.success&&JSON.stringify(r.data)===n)}function dt(o){let e=o.trim();if(!e)return!1;let t=f(e);if(!t.success||t.data.length!==1)return!1;let n=t.data[0];if(!n||typeof n!=`object`||Array.isArray(n))return!1;let r=n.createSurface;if(!r||typeof r!=`object`||Array.isArray(r))return!1;let s=r;return!(typeof s.surfaceId!=`string`||Array.isArray(s.components)&&s.components.length>0||s.dataModel&&typeof s.dataModel==`object`&&Object.keys(s.dataModel).length>0)}var St=/"version"\s*:\s*"v?1\.0"/i;var Rt=/"version"\s*:\s*"v?0\.9"/i;function pt(o){return St.test(o)?`v1.0`:Rt.test(o)?`v0.9`:null}var At=`registerMockRules`;var _t=`mockRulesConfig`;var P=`updateComponents`;var L=`updateDataModel`;var G=`components`;var bt=`rules`;var kt=`id`;var Dt=`children`;var gt=`mock_rules_container`;var O=class o{version=`v0.9`;getStarterDraft(e){return A}getBlankDraft(e,t=`sample-surface`){return V([{version:`v0.9`,createSurface:{surfaceId:t,catalogId:e||v,sendDataModel:!0}}])}isStarterDraft(e){let t=e.trim();if(!t)return!1;if(t===A.trim())return!0;let n=f(t);if(!n.success)return!1;let a=f(A);return a.success?JSON.stringify(n.data)===JSON.stringify(a.data):!1}isBlankDraft(e){let t=e.trim();if(!t)return!1;let n=f(t);if(!n.success||n.data.length!==1)return!1;let a=n.data[0];if(!a||typeof a!=`object`||Array.isArray(a))return!1;let r=a;if(r.version!==`v0.9`&&r.version!==`0.9`)return!1;let s=r.createSurface;if(!s||typeof s!=`object`||Array.isArray(s))return!1;let i=s;return!(typeof i.surfaceId!=`string`||`components`in i||`dataModel`in i)}sanitizeLayout(e){return $(e,t=>this.sanitizeBlock(t))}sanitizeBlock(e){if(e[At]||e[_t])return null;let t={};for(let[n,a]of Object.entries(e))x(n)||(t[n]=a);if(t[P]&&typeof t[P]==`object`&&t[P]!==null){let n=r({},t[P]);if(Array.isArray(n[G]))n[G]=n[G].filter(r=>r!==null&&typeof r==`object`&&!Array.isArray(r)?r[kt]!==gt:!0).map(r=>r!==null&&typeof r==`object`&&!Array.isArray(r)?w(r):r);t[P]=n}return t[L]&&typeof t[L]==`object`&&t[L]!==null&&(t[L]=R(t[L])),Object.keys(t).length===0?null:t}static ɵfac=function(t){return new(t||o)};static ɵprov=te({token:o,factory:o.ɵfac,providedIn:`root`})};function x(o){return o===`__proto__`||o===`constructor`||o===`prototype`}function R(o,e=[]){let t={};for(let[n,a]of Object.entries(o))e.includes(n)||x(n)||(a!==null&&typeof a==`object`&&!Array.isArray(a)?t[n]=R(a):Array.isArray(a)?t[n]=a.map(r=>r!==null&&typeof r==`object`&&!Array.isArray(r)?R(r):r):t[n]=a);return t}function w(o){let e={};for(let[t,n]of Object.entries(o))x(t)||t===bt||/^mock/i.test(t)||(t===Dt&&Array.isArray(n)?e[t]=n.filter(a=>a!==gt):n!==null&&typeof n==`object`&&!Array.isArray(n)?e[t]=w(n):Array.isArray(n)?e[t]=n.map(a=>a!==null&&typeof a==`object`&&!Array.isArray(a)?w(a):a):e[t]=n);return e}var It=new O;function $(o,e){let t=o.trim();if(!t)return``;let n=f(t);if(!n.success)return``;let a=e??(s=>It.sanitizeBlock(s)),r=n.data.map(s=>s&&typeof s==`object`&&!Array.isArray(s)?a(s):s).filter(s=>s!==null);return r.length>0?JSON.stringify(r):``}var Et=`registerMockRules`;var Ct=`mockRulesConfig`;var I=`createSurface`;var M=`updateComponents`;var N=`updateDataModel`;var g=`components`;var h=`dataModel`;var Pt=`id`;var Lt=`mock_rules_container`;var z=class o{version=`v1.0`;getStarterDraft(e){return _}getBlankDraft(e,t=`sample-surface`){return V([{version:`1.0`,createSurface:{surfaceId:t,catalogId:e||S}}])}isStarterDraft(e){let t=e.trim();if(!t)return!1;if(t===_.trim())return!0;let n=f(t);if(!n.success)return!1;let a=f(_);if(!a.success)return!1;let r$1=s=>s.map(i=>{if(i&&typeof i==`object`&&!Array.isArray(i)){let c=r({},i);return(c.version===`v1.0`||c.version===`1.0`)&&(c.version=`1.0`),c}return i});return JSON.stringify(r$1(n.data))===JSON.stringify(r$1(a.data))}isBlankDraft(e){let t=e.trim();if(!t)return!1;let n=f(t);if(!n.success||n.data.length!==1)return!1;let a=n.data[0];if(!a||typeof a!=`object`||Array.isArray(a))return!1;let r=a;if(r.version!==`v1.0`&&r.version!==`1.0`)return!1;let s=r[I];if(!s||typeof s!=`object`||Array.isArray(s))return!1;let i=s;return!(typeof i.surfaceId!=`string`||Array.isArray(i[g])&&i[g].length>0||i[h]&&typeof i[h]==`object`&&Object.keys(i[h]).length>0)}sanitizeLayout(e){return $(e,t=>this.sanitizeBlock(t))}sanitizeBlock(e){if(e[Et]||e[Ct])return null;let t={};for(let[n,a]of Object.entries(e))x(n)||(t[n]=a);if(t[I]&&typeof t[I]==`object`&&t[I]!==null){let n=r({},t[I]),a=Array.isArray(n[g])?this.sanitizeComponentsList(n[g]):void 0,r$2=n[h]&&typeof n[h]==`object`&&n[h]!==null?R(n[h]):void 0,s=R(n,[g,h]);a!==void 0&&(s[g]=a),r$2!==void 0&&(s[h]=r$2),t[I]=s}if(t[M]&&typeof t[M]==`object`&&t[M]!==null){let n=r({},t[M]),a=Array.isArray(n[g])?this.sanitizeComponentsList(n[g]):void 0,r$3=R(n,[g]);a!==void 0&&(r$3[g]=a),t[M]=r$3}return t[N]&&typeof t[N]==`object`&&t[N]!==null&&(t[N]=R(t[N])),Object.keys(t).length===0?null:t}sanitizeComponentsList(e){return e.filter(n=>n!==null&&typeof n==`object`&&!Array.isArray(n)?n[Pt]!==Lt:!0).map(n=>n!==null&&typeof n==`object`&&!Array.isArray(n)?w(n):n)}static ɵfac=function(t){return new(t||o)};static ɵprov=te({token:o,factory:o.ɵfac,providedIn:`root`})};var yt=class o{destroyRef=C(Lt$1);chatState=C(F);chatCleaner=C(B);catalogManagement=C(n3);startupConfigState=C(Cy);logger=C(wn).withTag(`[StateSync]`);v09Strategy=C(O);v10Strategy=C(z);previousCatalogId=null;isDraftEdited=!1;lastSynchronizedLayout=null;lastSamplePayload=null;_activeDraft=Pe$1(``);activeDraft=this._activeDraft.asReadonly();sessionResetNonce=Pe$1(0);userDraftInput$=new de;cancelPendingDraftSync$=new de;constructor(){let e=this.catalogManagement.activeCatalog();QHe(this.catalogManagement.activeCatalog).pipe(B0(this.destroyRef)).subscribe(n=>{let a=e!==null&&n===null;e=n,(n||a)&&this.syncCatalogDraft()}),QHe(this.catalogManagement.activeProtocolVersion).pipe(B0(this.destroyRef)).subscribe(n=>{this.handleProtocolVersionChange(n)}),QHe(this.catalogManagement.hasReceivedCatalogResponse).pipe(Ft(n=>n),B0(this.destroyRef)).subscribe(()=>{this.syncCatalogDraft()}),(this.startupConfigState.sharedA2uiPayload?QHe(this.startupConfigState.sharedA2uiPayload):qt(null)).pipe(Ft(n=>!!n),B0(this.destroyRef)).subscribe(n=>{this.injectExternalDraft(n)}),this.userDraftInput$.pipe(Zb(n=>Ia(300).pipe(Bt(()=>n),Is(this.cancelPendingDraftSync$))),B0(this.destroyRef)).subscribe(n=>{this.chatState.isProgrammaticStreamActive()||this.syncLayoutToHistory(n)})}updateDraft(e){this.isDraftEdited=!0,this._activeDraft.set(e),this.userDraftInput$.next(e)}injectExternalDraft(e){this.isDraftEdited=!0,this._activeDraft.set(e),this.userDraftInput$.next(e)}syncActiveDraftToHistory(){this.syncLayoutToHistory(this._activeDraft())}hasEditedDraft(){return this.isDraftEdited}hydrateActiveDraft(){return this._activeDraft()}commitLayoutFromLlm(e){this.cancelPendingDraftSync$.next(),this.isDraftEdited=!0,this.lastSynchronizedLayout=this.sanitizeLayout(e)||null,this._activeDraft.set(e)}flushDraft(){this.cancelPendingDraftSync$.next(),this.isDraftEdited=!1,this.lastSynchronizedLayout=null,this.lastSamplePayload=null,this.previousCatalogId=null;let e=this.catalogManagement.activeCatalog(),t=e&&Ys(e)||``;!this.startupConfigState.activeRenderer()?.samplePayload&&!t&&(t=this.catalogManagement.activeProtocolVersion()===`v1.0`?S:v),this.applyInitialDraft(t,!1)}resetToBlankDraft(){this.cancelPendingDraftSync$.next();let e=this.catalogManagement.activeCatalog(),t=this.catalogManagement.activeProtocolVersion(),n=t===`v1.0`?S:v,a=e&&Ys(e)||n;this.isDraftEdited=!1,this.lastSynchronizedLayout=null,this.lastSamplePayload=null,this.previousCatalogId=a;let s=this.getStrategy(t).getBlankDraft(a);this._activeDraft.set(s),this.sessionResetNonce.update(i=>i+1),this.syncLayoutToHistory(s)}syncCatalogDraft(){let e=this.catalogManagement.activeCatalog();if(e){let t=Ys(e)||``,n=this.previousCatalogId===null,a=this.previousCatalogId!==null&&this.previousCatalogId!==t;(n||a)&&!this.isDraftEdited&&this.applyInitialDraft(t),this.previousCatalogId=t}else this.previousCatalogId=null;this.catalogManagement.hasReceivedCatalogResponse()&&this.handleProtocolVersionChange(this.catalogManagement.activeProtocolVersion())}applyInitialDraft(e,t=!0){let n=this.getInitialDraft(e);this._activeDraft.set(n),(n||t)&&this.userDraftInput$.next(n)}handleProtocolVersionChange(e){if(!this.catalogManagement.hasReceivedCatalogResponse()||this.isDraftEdited)return;let t=this._activeDraft(),n=this.getStrategy(e),a=this.catalogManagement.activeCatalog(),r=a&&Ys(a)||``;r===v&&e===`v1.0`?r=S:r===S&&e===`v0.9`&&(r=v);let s=this.startupConfigState.activeRenderer()?.samplePayload;if(this.lastSamplePayload!==null&&t===this.lastSamplePayload){s!==t&&this.applyInitialDraft(r);return}if(t===``&&s){this.applyInitialDraft(r);return}if(ft(t)){let i=n.getStarterDraft(r);i!==t&&(this._activeDraft.set(i),this.userDraftInput$.next(i))}else if(dt(t)){let i=n.getBlankDraft(r||void 0);i!==t&&(this._activeDraft.set(i),this.userDraftInput$.next(i))}}getStrategy(e){return(e??this.catalogManagement.activeProtocolVersion())===`v1.0`?this.v10Strategy:this.v09Strategy}getInitialDraft(e){let t=this.startupConfigState.activeRenderer();if(t?.samplePayload)return this.lastSamplePayload=t.samplePayload,t.samplePayload;if(this.lastSamplePayload=null,!e)return``;let n=this.catalogManagement.activeProtocolVersion(),a=this.getStrategy(n);return e===v||e===S||e===`https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json`?a.getStarterDraft(e):a.getBlankDraft(e)}syncLayoutToHistory(e){if(e!==this._activeDraft())return;let t=this.sanitizeLayout(e);if(!t)return;let n=this.chatState.chatHistory();if(n.length>0&&t===this.lastSynchronizedLayout)return;if(this.lastSynchronizedLayout=t,n.length===0){this.chatState.setChatHistory([{role:`user`,content:t,isSnapshot:!0}]);return}let a=n[n.length-1];if(this.chatCleaner.isUserLayoutSnapshot(a)){let s=[...n];s[s.length-1]={role:`user`,content:t,isSnapshot:!0},this.chatState.setChatHistory(s)}else this.chatState.updateChatHistory(s=>[...s,{role:`user`,content:t,isSnapshot:!0}])}sanitizeLayout(e){let t=e.trim();if(!t)return``;let n=f(t);if(n.success?XF(n.data)===`v1.0`:pt(t)===`v1.0`){let s=this.v10Strategy.sanitizeLayout(t);return s||this.logger.warn(`Discarding malformed layout JSON during sanitization: not a valid JSON array`),s}let r=this.getStrategy().sanitizeLayout(t);return r||this.logger.warn(`Discarding malformed layout JSON during sanitization: not a valid JSON array`),r}static ɵfac=function(t){return new(t||o)};static ɵprov=te({token:o,factory:o.ɵfac,providedIn:`root`})};function Ot(o){if(typeof o.version!=`string`)return null;let e=o.version.trim();return e.length>0?e:null}function mt(o,e){if(!Array.isArray(o)||o.length===0)return{status:`indeterminate`};let t=null,n=null;for(let a of o){if(!a||typeof a!=`object`||Array.isArray(a))continue;let r=a,s=wt(r);if(!s)continue;let i=Ot(r);if(e)return{status:`detected`,version:s,anchor:i};if(t===null)t=s,n=i;else if(s!==t)return{status:`mixed`,anchor:i??n}}return t===null?{status:`indeterminate`}:{status:`detected`,version:t,anchor:n}}function Ce(o){return mt(o,!1)}function Pe(o){let e=mt(o,!0);return e.status===`detected`?e.version:null}function wt(o){if(typeof o.version==`string`){let t=o.version.trim();if(t===`v1.0`||t===`1.0`)return`v1.0`;if(t===`v0.9`||t===`0.9`)return`v0.9`}if(o.callRendererFunction!==void 0||o.agentFunctionResponse!==void 0||o.callAgentFunctionResponse!==void 0)return`v1.0`;if(o.createSurface&&typeof o.createSurface==`object`&&!Array.isArray(o.createSurface)){let t=o.createSurface;if(typeof t.catalogId==`string`&&(t.catalogId.includes(`v1_0`)||t.catalogId.includes(`v1.0`))||Array.isArray(t.components)&&t.components.length>0||t.dataModel&&typeof t.dataModel==`object`&&!Array.isArray(t.dataModel)&&Object.keys(t.dataModel).length>0)return`v1.0`;if(t.theme!==void 0)return`v0.9`}return J(o)||(o.beginRendering!==void 0?`v0.9`:null)}function J(o){if(!o||typeof o!=`object`)return null;if(Array.isArray(o)){for(let t of o){let n=J(t);if(n)return n}return null}let e=o;if(`@path`in e||`@call`in e)return`v1.0`;if(typeof e.path==`string`&&Object.keys(e).length===1||typeof e.call==`string`&&`returnType`in e)return`v0.9`;for(let[t,n]of Object.entries(e)){if(t===`__proto__`||t===`constructor`||t===`prototype`||t===`dataModel`)continue;if(t===`updateDataModel`&&n&&typeof n==`object`&&!Array.isArray(n)){let r=n;for(let[s,i]of Object.entries(r))if(s!==`value`){let c=J(i);if(c)return c}continue}let a=J(n);if(a)return a}return null}function xe(o,e){return{version:`1.0`,agentFunctionResponse:`error`in e?{functionCallId:o,error:e.error}:{functionCallId:o,value:e.value}}}function U(o){return o!==null&&typeof o==`object`&&!Array.isArray(o)}function b(o,e){let t=o[e];return delete o[e],t}function Me(o){let e=r({},o);if(`callAgentFunctionResponse`in e){let t=b(e,`callAgentFunctionResponse`);e.agentFunctionResponse===void 0&&t!==void 0&&(e.agentFunctionResponse=t)}if(U(e.agentFunctionResponse)){let t=e.agentFunctionResponse;if(`result`in t){let n=r({},t),a=b(n,`result`);n.value===void 0&&n.error===void 0&&(n.value=a),e.agentFunctionResponse=n}}if(U(e.callRendererFunction)){let t=e.callRendererFunction;if(t.call!==void 0&&!U(t.callFunction)){let n=r({},t),a=b(n,`call`),r$4=b(n,`args`),s=b(n,`catalogId`),i={"@call":String(a)};r$4!==void 0&&(i.args=r$4),s!==void 0&&(i.catalogId=s),n.callFunction=i,e.callRendererFunction=n}else if(U(t.callFunction)){let n=r({},t),a=b(n,`catalogId`),r$5=r({},t.callFunction);r$5.call!==void 0&&!r$5[`@call`]&&(r$5[`@call`]=String(b(r$5,`call`))),a!==void 0&&r$5.catalogId===void 0&&(r$5.catalogId=a),n.callFunction=r$5,e.callRendererFunction=n}}return e}var xt=(t=>(t.ORIGIN=`origin`,t.THEME=`theme`,t))(xt||{});export{yt as _,Me as a,Ut as c,dt as d,f,xt as g,xe as h,Jt as i,V as l,st as m,Ce as n,Mt as o,pt as p,F as r,Pe as s,B as t,at as u};