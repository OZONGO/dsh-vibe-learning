export const REMOTE_PACKAGE = 'dsh-vibe-learning'
export const REMOTE_NAMESPACE = 'vibeLearning'

export const REMOTE_METHODS = [
  'home',
  'getTopic',
  'createTopic',
  'deleteTopic',
  'setTopicModel',
  'setTopicPermission',
  'getSettings',
  'setSettings',
  'ask',
  'pollJob',
  'cancelJob',
  'updateQA',
  'deleteNote',
  'listFiles',
  'readFile',
  'generateSelfTest',
  'submitSelfTest',
  'addToReview',
  'listDue',
  'rateReview',
]

const codec = (name, parse) => ({
  mode: 'strict',
  typeSymbol: `${REMOTE_PACKAGE}#${name}`,
  create: () => ({ parse }),
})

const RESULT_CODEC = codec('Result', (value) => value)
const INPUT_CODEC = codec('Input', (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('vibeLearning input must be an object')
  }
  return value
})

function descriptor(method) {
  return {
    id: `${REMOTE_PACKAGE}#${REMOTE_NAMESPACE}/${method}`,
    service: REMOTE_NAMESPACE,
    namespace: REMOTE_NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    result: RESULT_CODEC,
    parameters: [{ name: 'input', wire: 'input', source: 'json', codec: INPUT_CODEC }],
  }
}

export const REMOTE_DESCRIPTORS = Object.freeze(REMOTE_METHODS.map(descriptor))

export function mountVibeLearningRemote(scope, service) {
  scope.provide(REMOTE_NAMESPACE, service)
  scope.typert.register({
    package: REMOTE_PACKAGE,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: REMOTE_DESCRIPTORS,
  })
}
