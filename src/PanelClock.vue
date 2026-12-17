<script setup>
import { ref, onUnmounted } from 'vue'
import { time } from './time.js'

const now = ref(Date.now())
const timer = setInterval(() => { now.value = Date.now() }, 1000)
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <time title="台灣時間">{{ time(now) }}</time>
</template>

<style scoped>
time { font-size: 13px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums }
@media (max-width: 850px) {
  time { white-space: normal; max-width: 6.5em; text-align: center }
}
</style>
