import { useCallback, useEffect, useRef, useState } from 'react';
import { listCfpSettings, type CfpSetting, type CfpSettings } from './cfpApi';

export type CfpSettingsState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; settings: CfpSettings };

/** As cinco datas. Só conta a resposta do último pedido; `replace` mete no sítio a que o servidor devolveu. */
export function useCfpSettings() {
  const [state, setState] = useState<CfpSettingsState>({ status: 'loading' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    listCfpSettings().then(
      (settings) => {
        if (mine === latest.current) setState({ status: 'ready', settings });
      },
      (error: unknown) => {
        if (mine === latest.current) setState({ status: 'error', error });
      },
    );
  }, []);

  useEffect(() => {
    load();
    return () => {
      latest.current += 1;
    };
  }, [load]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    load();
  }, [load]);

  const replace = useCallback(
    (setting: CfpSetting) =>
      setState((now) =>
        now.status === 'ready' ? { status: 'ready', settings: { ...now.settings, [setting.key]: setting } } : now,
      ),
    [],
  );

  return { state, retry, replace };
}
