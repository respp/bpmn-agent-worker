declare module 'bpmn-moddle' {
  // Only what the tests use.
  export interface ModdleElement {
    $type: string
    id?: string
    name?: string
    [key: string]: any
  }
  export default class BpmnModdle {
    fromXML(xml: string): Promise<{ rootElement: ModdleElement; warnings: unknown[] }>
  }
}
