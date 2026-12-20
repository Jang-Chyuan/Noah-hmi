<script setup>
import RequiredText from './RequiredText.vue'
defineProps({field:Object})
</script>
<template>
  <label class="density-input">
    <RequiredText :value="field.missing?null:field.draft">流體密度 kg/L</RequiredText>
    <input type="number" inputmode="decimal" required min="0.001" step="0.001"
      placeholder="必填" v-model.number="field.draft" :disabled="field.locked"
      @blur="field.save" @keydown.enter.prevent="$event.target.blur()" @input="field.error=''">
    <small v-if="field.error" role="alert">{{ field.error }}</small>
    <small v-else-if="field.draft!=='' && field.missing && !field.locked">{{ field.missing }}</small>
  </label>
</template>
<style scoped>
.density-input{display:grid;gap:3px;min-width:0;max-width:210px;color:var(--muted);font-size:13px}
input{width:100%;min-width:0;min-height:35px;background:#0e1d29;color:white;font-size:19px;padding:3px 6px}
input:invalid{border-color:#ffcb82}
small{color:#ffcb82}
</style>
