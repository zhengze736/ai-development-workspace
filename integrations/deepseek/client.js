window.__ModuleLoader__.load({
  id: 'adw-deepseek-desktop',
  factory: () => {
    // Runs in the installed DSH client. No reading the chat DOM, synthetic input or draft replacement.
    const inject = ['uiWorkspace']
    function apply(ctx) {
      ctx.effect(() => {
        const controller = new AbortController()
        const { signal } = controller
        const endpoint = '/api/adw-desktop-focus'
        const poll = async () => {
          while (!signal.aborted) {
            try {
              const response = await fetch(endpoint, { cache: 'no-store', signal })
              if (response.status === 204) continue
              if (!response.ok) throw Error('DSH focus route is unavailable')
              const { sessionId, ticket } = await response.json()
              if (signal.aborted) return
              if (!/^session-[0-9a-f-]{36}$/i.test(sessionId) || !/^[0-9a-f-]{36}$/i.test(ticket))
                throw Error('Invalid focus request')
              await ctx.uiWorkspace.openSession(sessionId)
              if (signal.aborted) return
              await fetch(endpoint + '?ack=' + ticket, { cache: 'no-store', signal })
            } catch {
              if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1500))
            }
          }
        }
        void poll()
        return () => controller.abort()
      }, 'adw-open-session')
    }

    return { inject, apply }
  },
})
