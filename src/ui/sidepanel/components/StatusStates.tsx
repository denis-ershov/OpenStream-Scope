import { extBrowser } from '../../../shared/browser';

/**
 * Скелетон-состояние загрузки (исключает пустой экран при инициализации панели).
 */
export function LoadingState({ message = 'Подключение к активной вкладке…' }: { message?: string }) {
  return (
    <section
      className="scope-card"
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={message}
    >
      <div className="scope-skeleton" style={{ width: '48%', height: '16px' }} />
      <div className="scope-skeleton" style={{ width: '85%' }} />
      <div className="scope-skeleton" style={{ width: '72%' }} />
      <div className="scope-grid-2" style={{ marginTop: '4px' }}>
        <div className="scope-skeleton" style={{ height: '36px' }} />
        <div className="scope-skeleton" style={{ height: '36px' }} />
      </div>
      <p className="scope-muted" style={{ margin: '4px 0 0' }}>
        {message}
      </p>
    </section>
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
}

/**
 * Пустое состояние раздела с понятным призывом к действию.
 */
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  actionDisabled = false,
}: EmptyStateProps) {
  return (
    <section className="scope-card" aria-label={title}>
      <div className="scope-stack">
        <h2 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>{title}</h2>
        <p className="scope-secondary" style={{ margin: 0 }}>
          {description}
        </p>
        {actionLabel && onAction ? (
          <div style={{ marginTop: '4px' }}>
            <button
              type="button"
              className="scope-btn scope-btn--primary scope-btn--full"
              onClick={onAction}
              disabled={actionDisabled}
            >
              {actionLabel}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

/**
 * Состояние ошибки с текстом причины и кнопкой повтора.
 */
export function ErrorState({
  title = 'Не удалось выполнить операцию',
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <section className="scope-card scope-card--danger" role="alert" aria-label={title}>
      <div className="scope-stack">
        <h2 style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--danger-text)' }}>
          {title}
        </h2>
        <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-primary)' }}>{message}</p>
        {onRetry ? (
          <div style={{ marginTop: '4px' }}>
            <button type="button" className="scope-btn" onClick={onRetry}>
              Повторить
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export interface NoPermissionsStateProps {
  originPattern: string;
  hostname?: string;
  onRequestPermission?: () => void;
  isRequesting?: boolean;
  errorMessage?: string | null;
}

/**
 * Состояние отсутствия прав доступа к сайту.
 * ВАЖНО: запрос `permissions.request` выполняется синхронно первым действием
 * в обработчике клика, без `await` до вызова (требование user gesture в Chrome/Firefox MV3).
 */
export function NoPermissionsState({
  originPattern,
  hostname,
  onRequestPermission,
  isRequesting = false,
  errorMessage,
}: NoPermissionsStateProps) {
  const handleGrantClick = () => {
    if (onRequestPermission) {
      onRequestPermission();
      return;
    }

    const permissionsApi = (
      extBrowser as unknown as {
        permissions?: {
          request?: (perms: { origins: string[] }) => Promise<boolean>;
        };
      }
    ).permissions;

    if (typeof permissionsApi?.request === 'function') {
      // Синхронный вызов в рамках пользовательского клика без предшествующего await
      void permissionsApi.request({ origins: [originPattern] });
    }
  };

  return (
    <section
      className="scope-card scope-card--warning"
      role="region"
      aria-label="Требуется доступ к сайту"
    >
      <div className="scope-stack">
        <h2 style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--warning-text)' }}>
          Требуется доступ к сайту
        </h2>
        <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-primary)' }}>
          Для инспектирования DOM и извлечения данных на домене{' '}
          <code className="scope-code-inline">{hostname || originPattern}</code> выдайте разовое
          разрешение расширению. Данные обрабатываются только локально в браузере.
        </p>
        {errorMessage ? (
          <p role="alert" style={{ margin: 0, fontSize: '12px', color: 'var(--danger-text)' }}>
            {errorMessage}
          </p>
        ) : null}
        <button
          type="button"
          className="scope-btn scope-btn--primary scope-btn--full"
          onClick={handleGrantClick}
          disabled={isRequesting}
        >
          {isRequesting ? 'Запрос разрешения…' : 'Предоставить доступ к сайту'}
        </button>
      </div>
    </section>
  );
}

export interface RestrictedPageStateProps {
  url?: string;
}

/**
 * Состояние системной или защищённой страницы браузера (`chrome://`, `about:`, Web Store и т.д.).
 */
export function RestrictedPageState({ url }: RestrictedPageStateProps) {
  return (
    <section
      className="scope-card scope-card--muted"
      role="region"
      aria-label="Системная страница недоступна"
    >
      <div className="scope-stack">
        <h2 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>
          Страница недоступна для инспектирования
        </h2>
        <p className="scope-secondary" style={{ margin: 0 }}>
          Браузер ограничивает работу расширений на системных страницах (
          <code className="scope-code-inline">chrome://</code>,{' '}
          <code className="scope-code-inline">about:</code>, магазины расширений). Откройте любую
          веб-страницу <code className="scope-code-inline">http://</code> или{' '}
          <code className="scope-code-inline">https://</code>.
        </p>
        {url ? <code className="scope-code">{url}</code> : null}
      </div>
    </section>
  );
}
