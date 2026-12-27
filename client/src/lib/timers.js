import { onBeforeUnmount, onMounted } from 'vue'

export function useTimerTicks(socket, getUsers) {
  const onTick = (timers) => {
    const remaining = new Map(timers.map((timer) => [timer.checkoutId, timer.timeRemainingSeconds]))
    for (const user of getUsers()) {
      // A delayed tick for a returned item must not affect the next checkout.
      const id = user?.checkout?.id
      if (id && remaining.has(id)) user.timeRemainingSeconds = remaining.get(id)
    }
  }
  onMounted(() => socket.on('checkout:tick', onTick))
  onBeforeUnmount(() => socket.off('checkout:tick', onTick))
}
