<script setup>
const model = defineModel({ type: String, required: true })
defineProps({ label: String })

function edit(event) {
  const value = event.target.value.replaceAll('-', '/')
  model.value = /^\d{8}$/.test(value) ? value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1/$2/$3') : value
}
</script>

<template>
  <div class="date-field">
    <label>{{ label }}
      <input class="typed" type="text" placeholder="yyyy/mm/dd" maxlength="10" autocomplete="off"
        :value="model" @input="edit">
    </label>
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="5" width="18" height="16" rx="2"/>
      <path d="M7 2v6m10-6v6M3 11h18"/>
    </svg>
    <input class="picker" type="date" :aria-label="label+'日曆'" :value="model.replaceAll('/', '-')"
      @click="$event.currentTarget.showPicker?.()" @input="edit">
  </div>
</template>

<style scoped>
.date-field { position:relative }
.typed { width: 10em; padding-right: 40px; font-variant-numeric:tabular-nums }
.typed::placeholder { color:#c3cfd9; opacity:1 }
svg { position:absolute; top:50%; right:11px; transform:translateY(-50%); width:18px; pointer-events:none }
.picker { position:absolute; inset:0 0 0 auto; width:40px; height:100%; opacity:0; cursor:pointer }
.date-field:has(.picker:focus-visible) svg { outline:2px solid #8ce0ff; outline-offset:4px }
</style>
