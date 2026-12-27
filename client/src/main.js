import { createApp } from 'vue'
import { io } from 'socket.io-client'
import App from './App.vue'
import router from './router/index.js'
import './assets/main.css'

const socket = io({ autoConnect: true, auth: { timerTicks: true } })

createApp(App)
  .provide('socket', socket)
  .use(router)
  .mount('#app')
