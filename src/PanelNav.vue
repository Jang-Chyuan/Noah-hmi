<script>
export const tabs = [
  ['home', '主畫面', 'M3 10l9-7 9 7M5 9v11h5v-6h4v6h5V9'],
  ['manual', '手動', 'M5 6h14M5 12h14M5 18h14M8 3v6m8 0v6m-5 0v6'],
  ['trend', '趨勢', 'M3 20h18M6 16v-4m5 4V9m5 7V6m5 10V3M3 10l6-5 4 2 5-5'],
  ['history', '紀錄', 'M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M4 12c0 4 16 4 16 0'],
  ['alarms', '警報', 'M5 17h14l-2-4V9a5 5 0 0 0-10 0v4zM10 20a2 2 0 0 0 4 0'],
  ['settings', '設定', 'M10 3h4l1 3 3-1 2 3-2 3v2l2 3-2 3-3-1-1 3h-4l-1-3-3 1-2-3 2-3v-2L4 8l2-3 3 1zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6']
]
</script>
<script setup>
defineProps({page:String})
const emit = defineEmits(['select'])
</script>
<template>
    <nav aria-label="主要畫面">
      <button v-for="[key, label, icon] in tabs" :key="key" :aria-current="page === key ? 'page' : undefined" @click="emit('select',key)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="icon"/></svg>
        {{ label }}
      </button>
    </nav>
</template>
