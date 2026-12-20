<script setup>
import {ref,watch} from 'vue'
const props=defineProps({value:[Boolean,Number,String]})
const changed=ref(false)
watch(()=>props.value, value=>{ changed.value=!!value })
</script>
<template>
  <span :key="value" class="required-text" :class="{missing:!value,selected:changed}"
    @animationend.self="changed=false"><slot /></span>
</template>
<style scoped>
.required-text.missing {color:#ffcb82;font-weight:700}
.required-text.missing::after {content:' *'}
@media (prefers-reduced-motion:no-preference) {
  .required-text.missing {animation:waiting 1.35s ease-in-out infinite}
  .required-text.selected {animation:confirmed .6s ease-in-out 2}
}
@keyframes waiting {50%{opacity:.5}}
@keyframes confirmed {50%{opacity:.45;color:#88ffda}}
</style>
