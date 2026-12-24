import { VibeLearningService } from './service.js'
import { mountVibeLearningRemote } from './remote.js'

export const name = 'dsh-vibe-learning'
export const inject = ['agents', 'agentDefaultModel', 'tools', 'systemPrompt', 'web', 'typert']

export function apply(ctx) {
  const service = new VibeLearningService(ctx)

  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    service.onAssistantStream(agent, frame)
  })

  ctx.effect(() => () => service.dispose(), 'vibe-learning: dispose jobs')

  ctx.inject(['typert'], (scope) => {
    mountVibeLearningRemote(scope, service)
  })

  ctx.inject(['commands'], (scope) => {
    scope.commands.register({
      name: 'learn',
      description: 'Start a Vibe Learning topic from a question',
      input: { hint: '<what do you want to learn?>' },
      handler: async ({ rawInput }) => {
        const question = String(rawInput ?? '').trim()
        if (!question) {
          service.store.requestOpen(null)
          service.publishChange('home')
          return { kind: 'success', text: 'Opened Vibe Learning.' }
        }
        const { topicId } = service.createTopic({ q: question })
        service.store.requestOpen(topicId, question)
        service.publishChange('home', topicId)
        return { kind: 'success', text: 'Started a Vibe Learning topic.' }
      },
    })
  })
}
