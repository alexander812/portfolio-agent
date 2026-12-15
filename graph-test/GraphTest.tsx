import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useUnit } from 'effector-react';
import { MAX_GRAPH_INPUT_LENGTH } from './contract.ts';
import { $graphInput, $graphOutcome, $graphPending, graphInputChanged, graphSubmitted } from './model.ts';
import './style.css';

/** Показывает пройденные шаги и последний ответ LangGraph. */
export function GraphTest() {
  const { text, outcome, pending, change, submit } = useUnit({
    text: $graphInput, outcome: $graphOutcome, pending: $graphPending,
    change: graphInputChanged, submit: graphSubmitted,
  });
  const result = outcome && 'result' in outcome ? outcome.result : null;
  const ageEntered = result?.age !== undefined;
  const [apiReady, setApiReady] = useState(!import.meta.env.DEV);

  // Подписка сообщает, что API снова готов принимать запросы после правки графа.
  useEffect(() => {
    if (!import.meta.env.DEV) return;

    let events: EventSource;
    let reconnectTimer: number | undefined;

    function connect() {
      events = new EventSource('/api/graph-test/ready');
      events.onmessage = () => setApiReady(true);
      events.onerror = () => {
        setApiReady(false);
        events.close();
        reconnectTimer = window.setTimeout(connect, 1_000);
      };
    }

    connect();
    return () => {
      events.close();
      window.clearTimeout(reconnectTimer);
    };
  }, []);

  /** Обрабатывает кнопку и Enter в форме без перезагрузки страницы. */
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (apiReady) submit();
  }

  let status = outcome && 'error' in outcome ? outcome.error : '';
  if (result) status = result.name ? 'Возраст и имя сохранены.' : ageEntered ? 'Отправь имя.' : 'Отправь возраст.';
  if (pending) status = 'Граф обрабатывает ввод…';
  if (!apiReady) status = 'Ожидаем запуска API…';

  console.log(['result', result]);
  return (
    <main className="layout">
      <section className="graph-test" aria-labelledby="graph-title">
        <header>
          <h1 id="graph-title">Тест графа LangGraph</h1>
          <p>Отправь возраст, затем имя.</p>
        </header>

        <div className="graph-test-body">
          <form onSubmit={handleSubmit}>
            <label htmlFor="graph-input">Ввод для графа</label>
            <div className="graph-test-input-row">
              <input id="graph-input" type="text" value={text} maxLength={MAX_GRAPH_INPUT_LENGTH}
                onChange={event => change(event.target.value)} />
              <button type="submit" disabled={!apiReady || pending}>Отправить</button>
            </div>
          </form>

          <div className="graph-test-route" data-active={ageEntered} aria-label="Шаги графа">
            <span className="graph-test-start">START</span>
            <span className="graph-test-edge"><code>возраст</code><span aria-hidden="true">→</span></span>
            <span className="graph-test-node">addAge</span>
            <span className="graph-test-edge"><code>следующий ввод</code><span aria-hidden="true">→</span></span>
            <span className="graph-test-node">addName</span>
          </div>

          <p className="graph-test-status" role="status">{status}</p>
          {result && <pre className="graph-test-result" aria-label="Результат графа">{JSON.stringify(result, null, 2)}</pre>}
        </div>
      </section>
    </main>
  );
}
