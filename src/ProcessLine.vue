<script setup>
defineProps({ lanes: Array, stock: String, net: String })
</script>
<template>
  <svg viewBox="0 0 1000 200" role="img" aria-label="左側運輸車經進料泵送入儲存槽，右側卸料泵由儲存槽送至運輸車">
    <defs>
      <g id="tanker">
        <path d="M0 119V93L16 69H40V119Z M6 92L19 74H33V92Z" fill-rule="evenodd"/>
        <rect x="40" y="58" width="104" height="61" rx="19"/>
        <path d="M76 58V51H102V58 M2 123H148"/>
        <circle cx="26" cy="125" r="12"/><circle cx="116" cy="125" r="12"/>
      </g>
    </defs>
    <g v-for="(lane,i) in lanes" :key="i" :transform="'translate('+(i?578:14)+' 0)'"
       :class="{active:lane.running}" :style="{color:i?'#74caff':'#52e2bd'}">
      <g class="metal">
        <use href="#tanker" :transform="i?'translate(408 0) scale(-1 1)':''"/>
      </g>
      <text :x="i?316:92" y="96">NaOH</text>
      <g :transform="'translate('+(i?0:144)+' 0)'">
        <path d="M0 94H264" stroke="#486379" stroke-width="11"/>
        <path v-if="lane.flow>0" class="stream" d="M0 94H264" stroke="currentColor" stroke-width="6"/>
        <path d="M13 84L24 94L13 104M110 84L121 94L110 104M242 84L253 94L242 104" fill="none" stroke="#d7efff" stroke-width="4"/>
        <circle cx="67" cy="94" r="30" class="metal"/>
        <path d="M57 78L82 94L57 110Z" fill="currentColor"/>
        <text x="67" y="40" class="accent">{{ i?'卸料':'進料' }}</text>
        <text x="67" y="158">Q{{ i+1 }} {{ lane.running?'運轉':'停止' }}</text>
        <rect x="132" y="63" width="104" height="62" rx="9" class="metal"/>
        <text x="184" y="91" class="accent">{{ lane.station===null?'—':lane.flow.toFixed(2) }}</text>
        <text x="184" y="114" font-size="16">L/min</text>
        <text x="184" y="158">{{ lane.station===null?'未指定':'ID '+lane.station }}</text>
      </g>
    </g>
    <rect x="422" y="16" rx="21" width="156" height="168" class="metal"/>
    <text x="500" y="51">槽內淨變化</text>
    <text x="500" y="89" class="quantity">{{ stock }}</text>
    <text x="500" y="113" font-size="16">L</text>
    <path d="M435 125H565" stroke="#60788c"/>
    <text x="500" y="149" font-size="16">淨流量 L/min</text>
    <text x="500" y="173">{{ net }}</text>
  </svg>
</template>
<style scoped>
svg { width:100%; display:block; font: 19px system-ui; text-anchor:middle }
text { fill:#daebf7 }
.metal { fill:#203546; stroke:#849fb3; stroke-width:2.5 }
.active .metal { stroke:currentColor }
.accent,.quantity { font-weight:700; fill:currentColor }
.quantity { font-size:23px }
.stream { stroke-dasharray:14 9; animation:travel .7s linear infinite }
@keyframes travel { to { stroke-dashoffset:-23 } }
@media (prefers-reduced-motion:reduce){.stream {animation:none}}
</style>
