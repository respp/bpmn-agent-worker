import Fastify from 'fastify'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

// Serves the process diagram read-only with bpmn-js, to walk someone
// through it without opening a modeler.
const require = createRequire(import.meta.url)
const bpmnJsDist = join(require.resolve('bpmn-js/package.json'), '..', 'dist')
const diagram = join(import.meta.dirname, '..', 'bpmn', 'customer-intake.bpmn')

const page = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>customer-intake</title>
  <link rel="stylesheet" href="/bpmn-js/assets/bpmn-js.css">
  <style>html, body, #canvas { height: 100%; margin: 0 }</style>
</head>
<body>
  <div id="canvas"></div>
  <script src="/bpmn-js/bpmn-viewer.production.min.js"></script>
  <script>
    const viewer = new BpmnJS({ container: '#canvas' })
    fetch('/diagram.bpmn')
      .then((r) => r.text())
      .then((xml) => viewer.importXML(xml))
      .then(() => viewer.get('canvas').zoom('fit-viewport'))
      .catch((err) => { document.body.textContent = 'could not render: ' + err.message })
  </script>
</body>
</html>`

export function buildViewer() {
  const app = Fastify()
  app.get('/', async (_req, reply) => reply.type('text/html').send(page))
  app.get('/diagram.bpmn', async (_req, reply) => reply.type('application/xml').send(await readFile(diagram)))
  app.get('/bpmn-js/bpmn-viewer.production.min.js', async (_req, reply) =>
    reply.type('application/javascript').send(await readFile(join(bpmnJsDist, 'bpmn-viewer.production.min.js'))),
  )
  app.get('/bpmn-js/assets/bpmn-js.css', async (_req, reply) =>
    reply.type('text/css').send(await readFile(join(bpmnJsDist, 'assets', 'bpmn-js.css'))),
  )
  return app
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.VIEWER_PORT ?? 8098)
  await buildViewer().listen({ port, host: '127.0.0.1' })
  console.log(`diagram on http://127.0.0.1:${port}`)
}
