'use client';

import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  QRCode,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';

import { outdoorUnits } from '@/lib/aircon';
import { fetchJson, mutateJson } from '@/lib/api';

const { Title, Text } = Typography;

const ACCOUNTS_URL = '/api/hub/admin/provider-accounts';
const CONNECTIONS_URL = '/api/hub/admin/provider-connections';

// Shared with the dashboard page — the operator's last-viewed home id.
const PREFS_KEY = 'eq.dashboard';

// Providers whose credentials are managed here. SP Digital runs on a shared
// Equilux login; older SP rows without an account stay read-only (eq-ai-seeded).
// Smart Life is the owner's own Tuya account, linked here by a QR they scan:
// the fallback for devices that can't be paired in the Equilux app (the default).
const PROVIDERS = [
  { value: 'fusionsolar', label: 'FusionSolar' },
  { value: 'sp_digital', label: 'SP Digital' },
  { value: 'wallbox', label: 'Wallbox' },
  { value: 'daikin', label: 'Daikin' },
  { value: 'tuya', label: 'Smart Life' },
];
const PROVIDER_LABELS = Object.fromEntries(PROVIDERS.map((p) => [p.value, p.label]));
// Run on Equilux's shared (aggregated) logins: new accounts default to aggregated.
const SHARED_PROVIDERS = ['fusionsolar', 'sp_digital'];

// Credential shape per provider (see eq-ai adapters). `secret` renders a password input.
const CREDENTIAL_FIELDS = {
  fusionsolar: [
    { name: 'username', label: 'Username' },
    { name: 'system_code', label: 'System code', secret: true },
  ],
  sp_digital: [{ name: 'refresh_token', label: 'Refresh token (from the SP login script)', secret: true }],
  wallbox: [
    { name: 'email', label: 'Email' },
    { name: 'password', label: 'Password', secret: true },
  ],
  daikin: [
    { name: 'user_id', label: 'User id' },
    { name: 'password', label: 'Password', secret: true },
    { name: 'client_id', label: 'Client id' },
    { name: 'client_secret', label: 'Client secret', secret: true },
    { name: 'uuid', label: 'UUID' },
  ],
};

// Smart Life QR: how often to ask whether it was scanned, and how long to show
// it (the app's own values, eq-client connect_device_screen.dart; eq-ai holds a
// scan for 10 min, so one approved near the end still saves).
const QR_POLL_MS = 3000;
const QR_LIFETIME_MS = 5 * 60 * 1000;

// DRF list endpoints may or may not be paginated.
const rows = (data) => (Array.isArray(data) ? data : data?.results ?? []);

const STATUS_COLORS = {
  requested: 'gold',
  connected: 'green',
  pending: 'blue',
  expired: 'orange',
  error: 'red',
  revoked: 'default',
};

/** Link an owner's Smart Life account: their User Code (in the Smart Life app)
 *  → a QR they scan and approve in Smart Life. Calls `onScanned({user_code,
 *  qr_token})` once approved, or `onScanned(null)` when a new QR replaces it;
 *  the dialog then saves the account with those credentials by itself, as this
 *  same admin (eq-hub admin_apis: eq-ai hands the scan only to whoever started
 *  the QR). `onWaiting(true)` while a QR is on screen and not yet approved. */
function SmartLifeQr({ onScanned, onWaiting }) {
  const [userCode, setUserCode] = useState('');
  const [qr, setQr] = useState(null); // { userCode, qrToken, value }
  const [expired, setExpired] = useState(false);
  const [scanned, setScanned] = useState(false);

  const start = useMutation({
    mutationFn: (code) => mutateJson(`${ACCOUNTS_URL}/qr-login`, 'POST', { provider: 'tuya', user_code: code }),
    onSuccess: (data, code) => {
      setQr({ userCode: code, qrToken: data.qr_token, value: data.qr });
      setExpired(false);
      setScanned(false);
      onScanned(null);
    },
  });

  const status = useQuery({
    queryKey: ['smart-life-qr', qr?.qrToken],
    queryFn: () =>
      mutateJson(`${ACCOUNTS_URL}/qr-login-status`, 'POST', {
        provider: 'tuya',
        user_code: qr.userCode,
        qr_token: qr.qrToken,
      }),
    enabled: Boolean(qr) && !expired && !scanned,
    // eq-hub's 400 means eq-ai refused the code (expired or unknown): asking
    // again won't change that, so stop until a new QR.
    refetchInterval: (query) => {
      const s = query.state.error?.status;
      return s >= 400 && s < 500 ? false : QR_POLL_MS;
    },
    retry: false,
  });

  // A scan belongs to the QR on screen: drop it when this unmounts (provider
  // switched away from Smart Life), so it can't be saved under another label.
  useEffect(() => () => onScanned(null), [onScanned]);

  useEffect(() => {
    // A refused code (eq-hub 400) is dead too: polling stops, nothing to wait for.
    onWaiting(Boolean(qr) && !scanned && !expired && !status.isError);
  }, [qr, scanned, expired, status.isError, onWaiting]);
  useEffect(() => () => onWaiting(false), [onWaiting]);

  useEffect(() => {
    if (!qr || scanned || !status.data?.scanned) return;
    setScanned(true);
    onScanned({ user_code: qr.userCode, qr_token: qr.qrToken });
  }, [qr, scanned, status.data, onScanned]);

  // At the end, ask once more so a scan approved since the last poll counts.
  const { refetch } = status;
  useEffect(() => {
    if (!qr || scanned) return undefined;
    const id = setTimeout(() => refetch().finally(() => setExpired(true)), QR_LIFETIME_MS);
    return () => clearTimeout(id);
  }, [qr, scanned, refetch]);

  const code = userCode.trim();
  const message = scanned
    ? 'Scanned. Saving the account…'
    : expired
      ? 'Expired. Refresh for a new code.'
      : 'Send this to the owner to scan in the Smart Life app and approve. Waiting for the scan…';

  return (
    <Space direction="vertical" style={{ width: '100%', marginTop: 8 }}>
      <Space.Compact style={{ width: '100%' }}>
        <Input
          placeholder="Owner's Smart Life User Code"
          value={userCode}
          onChange={(e) => setUserCode(e.target.value)}
          autoComplete="off"
        />
        <Button onClick={() => start.mutate(code)} disabled={!code} loading={start.isPending}>
          {qr ? 'New QR' : 'Show QR'}
        </Button>
      </Space.Compact>
      {start.isError && <Alert type="error" showIcon message={start.error.message} />}
      {qr && (
        <Space direction="vertical" align="center" style={{ width: '100%' }}>
          <QRCode
            value={qr.value}
            size={200}
            status={scanned ? 'scanned' : expired ? 'expired' : 'active'}
            onRefresh={() => start.mutate(qr.userCode)}
          />
          <Text type={scanned ? 'success' : 'secondary'}>{message}</Text>
        </Space>
      )}
      {status.isError && !scanned && <Alert type="error" showIcon message={status.error.message} />}
    </Space>
  );
}

/** Create/edit a provider account. Credentials are required on create; on edit
 *  they're only sent when every field is filled in (Smart Life: when a new QR
 *  was scanned, which re-links the account). */
function AccountModal({ open, account, onClose }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const provider = Form.useWatch('provider', form);
  const editing = Boolean(account);
  const [scan, setScan] = useState(null); // Smart Life: { user_code, qr_token }
  const [scanMissing, setScanMissing] = useState(false);
  const [qrWaiting, setQrWaiting] = useState(false);
  // One save at a time: the scan's auto-submit and a Save click can both reach
  // onFinish before save.isPending re-renders, which would POST twice.
  const saving = useRef(false);
  const onScanned = useCallback((s) => {
    setScan(s);
    if (s) setScanMissing(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    setScan(null);
    setScanMissing(false);
    setQrWaiting(false);
    form.resetFields();
    form.setFieldsValue(
      account
        ? {
            provider: account.provider,
            label: account.label,
            aggregated: account.aggregated,
            base_url: account.base_url,
            invite_email: account.invite_email ?? '',
          }
        : { provider: 'fusionsolar', aggregated: true, base_url: '', invite_email: '' },
    );
  }, [open, account, form]);

  const save = useMutation({
    onSettled: () => {
      saving.current = false;
    },
    mutationFn: (body) =>
      editing
        ? mutateJson(`${ACCOUNTS_URL}/${account.id}`, 'PATCH', body)
        : mutateJson(ACCOUNTS_URL, 'POST', body),
    onSuccess: (_, body) => {
      message.success(
        body.provider === 'tuya' && body.credentials
          ? 'Smart Life account linked'
          : editing ? 'Account updated' : 'Account created',
      );
      queryClient.invalidateQueries({ queryKey: ['provider-accounts'] });
      onClose();
    },
  });

  // A Smart Life scan saves the account as soon as it's approved: no Save to
  // press (an early Save used to keep the old login and still say "updated").
  // A new account missing its label stops at the form's error; Save then.
  useEffect(() => {
    if (scan) form.submit();
  }, [scan, form]);

  const onFinish = (values) => {
    if (saving.current) return;
    if (values.provider === 'tuya') {
      // A QR is on screen but not approved yet: saving now would keep the old
      // login. The scan saves by itself once approved.
      if ((!editing || qrWaiting) && !scan) {
        setScanMissing(true);
        return;
      }
      saving.current = true;
      save.mutate({
        provider: 'tuya',
        label: values.label,
        aggregated: false,
        base_url: '',
        invite_email: '',
        ...(scan ? { credentials: scan } : {}),
      });
      return;
    }
    const fields = CREDENTIAL_FIELDS[values.provider] ?? [];
    const creds = values.credentials ?? {};
    const filled = fields.filter((f) => creds[f.name]?.trim());
    const body = {
      provider: values.provider,
      label: values.label,
      aggregated: values.provider === 'sp_digital' || Boolean(values.aggregated),
      base_url: values.base_url ?? '',
      invite_email: values.provider === 'sp_digital' ? (values.invite_email ?? '').trim() : '',
    };
    if (filled.length === fields.length) {
      body.credentials = Object.fromEntries(fields.map((f) => [f.name, creds[f.name].trim()]));
    } else if (filled.length > 0) {
      form.setFields([{ name: ['credentials', fields[0].name], errors: ['Fill in every credential field, or none to keep the current ones.'] }]);
      return;
    }
    saving.current = true;
    save.mutate(body);
  };

  return (
    <Modal
      open={open}
      title={editing ? `Edit account — ${account.label}` : 'New provider account'}
      okText="Save"
      confirmLoading={save.isPending}
      onOk={() => form.submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      {save.isError && <Alert type="error" showIcon message={save.error.message} style={{ marginBottom: 16 }} />}
      <Form form={form} layout="vertical" onFinish={onFinish}>
        <Form.Item name="provider" label="Provider" rules={[{ required: true }]}>
          <Select
            options={PROVIDERS}
            disabled={editing}
            onChange={(v) => form.setFieldValue('aggregated', SHARED_PROVIDERS.includes(v))}
          />
        </Form.Item>
        <Form.Item name="label" label="Label" rules={[{ required: true }]}>
          <Input placeholder="e.g. Equilux installer account" />
        </Form.Item>
        {provider !== 'tuya' && (
          <>
            <Form.Item
              name="aggregated"
              label="Aggregated (one account covering many homes)"
              valuePropName="checked"
            >
              {/* SP Digital only runs on the shared login. */}
              <Switch disabled={provider === 'sp_digital'} />
            </Form.Item>
            <Form.Item name="base_url" label="Base URL">
              <Input placeholder="https://…" />
            </Form.Item>
          </>
        )}
        {provider === 'sp_digital' && (
          <Form.Item
            name="invite_email"
            label="Invite email"
            extra="The SP login owners share their home with. The app shows the newest shared SP account's email, so add a new account to move new homes to a fresh login."
            rules={[{ type: 'email' }]}
          >
            <Input placeholder="sp1@equilux-ai.com" autoComplete="off" />
          </Form.Item>
        )}
        <Text type="secondary">
          {provider === 'tuya'
            ? editing
              ? 'Smart Life login: show a new QR to re-link it (it saves once the owner approves), or leave it to keep the current one.'
              : 'Smart Life login: show a QR for the owner to scan. The account saves once they approve it.'
            : editing
              ? 'Credentials — leave blank to keep the current ones.'
              : 'Credentials'}
        </Text>
        {provider === 'tuya' && <SmartLifeQr onScanned={onScanned} onWaiting={setQrWaiting} />}
        {provider === 'tuya' && scanMissing && (
          <Alert
            type="error"
            showIcon
            message={
              qrWaiting
                ? 'Waiting for the owner to approve the QR. The account saves by itself once they do.'
                : 'Show a QR and wait for the owner to scan it first.'
            }
            style={{ marginTop: 8 }}
          />
        )}
        {(CREDENTIAL_FIELDS[provider] ?? []).map((f) => (
          <Form.Item
            key={`${provider}-${f.name}`}
            name={['credentials', f.name]}
            label={f.label}
            rules={editing ? [] : [{ required: true, whitespace: true }]}
            style={{ marginTop: 8 }}
          >
            {f.secret ? <Input.Password autoComplete="new-password" /> : <Input autoComplete="off" />}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}

function AccountsSection({ accounts }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [modal, setModal] = useState({ open: false, account: null });

  const remove = useMutation({
    mutationFn: (id) => mutateJson(`${ACCOUNTS_URL}/${id}`, 'DELETE'),
    onSuccess: () => {
      message.success('Account deleted');
      queryClient.invalidateQueries({ queryKey: ['provider-accounts'] });
    },
    onError: (e) => message.error(e.message),
  });

  const list = rows(accounts.data);
  const hasCount = list.some((a) => a.connection_count !== undefined);
  const currentSp = currentSpLogin(list);

  const columns = [
    { title: 'Label', dataIndex: 'label' },
    { title: 'Provider', dataIndex: 'provider', render: (p) => PROVIDER_LABELS[p] ?? p },
    {
      title: 'Aggregated',
      dataIndex: 'aggregated',
      render: (v) => (v ? <Tag color="purple">Aggregated</Tag> : <Tag>Per user</Tag>),
    },
    { title: 'Base URL', dataIndex: 'base_url', render: (v) => v || <Text type="secondary">default</Text> },
    {
      title: 'Invite email',
      key: 'invite_email',
      render: (_, a) =>
        a.invite_email ? (
          <Space size={4}>
            {a.invite_email}
            {a.id === currentSp?.id && <Tag color="green">Current</Tag>}
          </Space>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    ...(hasCount ? [{ title: 'Connections', dataIndex: 'connection_count' }] : []),
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, a) => (
        <Space>
          <Button size="small" onClick={() => setModal({ open: true, account: a })}>
            Edit
          </Button>
          <Popconfirm
            title="Delete this account?"
            description="Only possible once no connection uses it."
            onConfirm={() => remove.mutate(a.id)}
          >
            <Button size="small" danger loading={remove.isPending && remove.variables === a.id}>
              Delete
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card
      title="Provider accounts"
      extra={
        <Button type="primary" onClick={() => setModal({ open: true, account: null })}>
          New account
        </Button>
      }
    >
      {accounts.isError && <Alert type="error" showIcon message={accounts.error.message} style={{ marginBottom: 16 }} />}
      <Table rowKey="id" size="small" loading={accounts.isLoading} dataSource={list} columns={columns} pagination={false} />
      <AccountModal
        open={modal.open}
        account={modal.account}
        onClose={() => setModal({ open: false, account: null })}
      />
    </Card>
  );
}

/** Groups of the home's aircons that share one outdoor unit (condenser), saved
 *  as the Daikin connection's `scope.outdoor_units`. Units left out each have
 *  their own; shared units all report the condenser's total energy. */
function OutdoorUnitsField({ homeId, open }) {
  const states = useQuery({
    queryKey: ['latest-states', homeId],
    queryFn: () => fetchJson(`/api/hub/stats/${encodeURIComponent(homeId)}/latest-states`),
    enabled: open && Boolean(homeId),
  });
  const options = [
    ...new Map(
      (states.data ?? [])
        .filter((r) => r.source === 'daikin')
        .map((r) => [r.source_entity_id, { value: r.source_entity_id, label: r.device_name || r.source_entity_id }]),
    ).values(),
  ].sort((a, b) => a.label.localeCompare(b.label));

  return (
    <Form.Item
      label="Shared outdoor units"
      extra="One row per condenser serving two or more aircons. Aircons not listed have their own."
    >
      <Form.List
        name="outdoor_units"
        rules={[
          {
            validator: async (_, groups) => {
              const all = (groups ?? []).flat().filter(Boolean);
              if (new Set(all).size !== all.length) throw new Error('An aircon can only be on one outdoor unit.');
            },
          },
        ]}
      >
        {(fields, { add, remove }, { errors }) => (
          <>
            {fields.map((field) => (
              <Space key={field.key} align="baseline" style={{ display: 'flex' }}>
                <Form.Item
                  {...field}
                  rules={[{ required: true, type: 'array', min: 2, message: 'Pick at least two aircons.' }]}
                  style={{ width: 360, marginBottom: 8 }}
                >
                  <Select mode="multiple" placeholder="Aircons on this condenser" options={options}
                    loading={states.isLoading} optionFilterProp="label" />
                </Form.Item>
                <MinusCircleOutlined onClick={() => remove(field.name)} />
              </Space>
            ))}
            <Button type="dashed" onClick={() => add([])} icon={<PlusOutlined />}>
              Add shared outdoor unit
            </Button>
            <Form.ErrorList errors={errors} />
          </>
        )}
      </Form.List>
    </Form.Item>
  );
}

/** The current SP Digital login: the newest shared account with an invite
 *  email — the one the app asks owners to invite (eq-hub serializers.invite_email). */
function currentSpLogin(accounts) {
  return accounts
    .filter((a) => a.provider === 'sp_digital' && a.aggregated && a.invite_email)
    .reduce((best, a) => (!best || dayjs(a.created).isAfter(dayjs(best.created)) ? a : best), null);
}

/** Equilux's shared (aggregated) account id for a provider: SP Digital's
 *  current login, or FusionSolar's only shared account if there's exactly one. */
function sharedAccount(accounts, provider) {
  if (provider === 'sp_digital') return currentSpLogin(accounts)?.id;
  const shared = accounts.filter((a) => a.provider === provider && a.aggregated);
  return shared.length === 1 ? shared[0].id : undefined;
}

/** Owners who agreed in the app to Equilux linking a staff-linked vendor
 *  (FusionSolar): connections in status `requested`, oldest first. Once the
 *  vendor has added the home to the Equilux account, Connect fills in the
 *  account + plant; saving moves it to pending and off this list. A request
 *  stays here until it's connected. */
function RequestedConnectionsSection({ accounts }) {
  const [modal, setModal] = useState({ open: false, connection: null });
  const requested = useQuery({
    queryKey: ['requested-connections'],
    queryFn: () => fetchJson(`${CONNECTIONS_URL}?status=requested`),
  });

  const columns = [
    { title: 'Home', key: 'home', render: (_, c) => (
      <Space direction="vertical" size={0}>
        {c.home_name || <Text type="secondary">unnamed</Text>}
        <Text type="secondary" copyable style={{ fontSize: 12 }}>{c.home}</Text>
      </Space>
    ) },
    { title: 'Owner', dataIndex: 'owner_email', render: (v) => (v ? <Text copyable>{v}</Text> : '—') },
    { title: 'Provider', dataIndex: 'provider', render: (p) => PROVIDER_LABELS[p] ?? p },
    { title: 'Agreed', dataIndex: 'created', render: (v) => dayjs(v).format('YYYY-MM-DD HH:mm') },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, c) => (
        <Button size="small" type="primary" onClick={() => setModal({ open: true, connection: c })}>
          Connect
        </Button>
      ),
    },
  ];

  return (
    <Card title="Waiting to be linked">
      <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
        These owners agreed in the app to Equilux linking their home. FusionSolar: ask Huawei to add the
        plant to the Equilux account, then Connect and pick the plant. SP Digital: the owner shares their
        home with the current SP login in the SP app; Connect and enter the home's premise id.
      </Text>
      {requested.isError && <Alert type="error" showIcon message={requested.error.message} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        size="small"
        loading={requested.isLoading}
        dataSource={rows(requested.data)}
        columns={columns}
        pagination={false}
        locale={{ emptyText: 'No one waiting' }}
        scroll={{ x: true }}
      />
      <ConnectionModal
        open={modal.open}
        connection={modal.connection}
        homeId={modal.connection?.home ?? ''}
        accounts={accounts}
        onClose={() => setModal({ open: false, connection: null })}
      />
    </Card>
  );
}

/** Create/edit one home's connection: provider, account, (for an aggregated
 *  FusionSolar account) the station codes this home is scoped to, and (for
 *  Daikin) which aircons share an outdoor unit. */
function ConnectionModal({ open, connection, homeId, accounts, onClose }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const provider = Form.useWatch('provider', form);
  const accountId = Form.useWatch('account', form);
  const editing = Boolean(connection);
  // Completing an owner's request: provider fixed, account defaults to the
  // shared one (derived id, so a refetch of the list doesn't reset the form).
  const completing = connection?.status === 'requested';
  // SP Digital always goes on the current SP login; staff never pick it.
  // An SP request remembers the login the owner was shown (scope.invited_account).
  const defaultAccount = completing || connection?.provider === 'sp_digital'
    ? connection.scope?.invited_account ?? sharedAccount(accounts, connection.provider)
    : undefined;

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      connection
        ? {
            provider: connection.provider,
            // A FusionSolar request has no account yet: it always goes on
            // Equilux's shared one, so pick that.
            account: connection.account ?? defaultAccount,
            enabled: connection.enabled ?? true,
            station_codes: connection.scope?.station_codes ?? [],
            premise_id: connection.scope?.premise_id ?? '',
            outdoor_units: outdoorUnits([connection]),
          }
        : { provider: 'fusionsolar', enabled: true, station_codes: [], outdoor_units: [] },
    );
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open only
  }, [open, connection, defaultAccount, form]);

  const account = accounts.find((a) => a.id === accountId);
  const needsStations = account?.aggregated && account?.provider === 'fusionsolar';
  // A shared SP login sees every home that invited it; this home is its premise.
  const needsPremise = account?.aggregated && account?.provider === 'sp_digital';

  const stations = useQuery({
    queryKey: ['account-stations', accountId],
    queryFn: () => fetchJson(`${ACCOUNTS_URL}/${accountId}/stations`),
    enabled: open && Boolean(needsStations),
    retry: false,
  });

  // The premises the shared SP login can see, each marked linked or not, and —
  // for this connection's home — why an unlinked one looks like it.
  const premises = useQuery({
    queryKey: ['account-premises', accountId, connection?.id ?? null],
    queryFn: () =>
      fetchJson(
        `${ACCOUNTS_URL}/${accountId}/premises${connection?.id ? `?connection=${encodeURIComponent(connection.id)}` : ''}`,
      ),
    enabled: open && Boolean(needsPremise),
    retry: false,
  });
  const premiseRows = premises.data?.premises ?? [];
  const currentPremise = connection?.scope?.premise_id;
  const premiseChoices = premiseRows.filter((p) => !p.linked_home || p.id === currentPremise);
  const matched = premiseChoices.filter((p) => p.match?.length);
  const premiseId = Form.useWatch('premise_id', form);
  const chosenPremise = premiseRows.find((p) => p.id === premiseId);

  // One clear match for a request: preselect it; staff confirm by saving.
  useEffect(() => {
    if (!open || !completing || form.getFieldValue('premise_id')) return;
    if (matched.length === 1) form.setFieldValue('premise_id', matched[0].id);
  }, [open, completing, matched, form]);

  const save = useMutation({
    mutationFn: (body) =>
      editing
        ? mutateJson(`${CONNECTIONS_URL}/${connection.id}?home=${encodeURIComponent(homeId)}`, 'PATCH', body)
        : mutateJson(CONNECTIONS_URL, 'POST', body),
    onSuccess: () => {
      message.success(editing ? 'Connection updated' : 'Connection created');
      queryClient.invalidateQueries({ queryKey: ['provider-connections', homeId] });
      queryClient.invalidateQueries({ queryKey: ['requested-connections'] });
      onClose();
    },
  });

  const onFinish = (values) => {
    // Keep any other scope keys (e.g. charger_ids) the connection already has.
    const scope = { ...(connection?.scope ?? {}) };
    if (needsStations) scope.station_codes = values.station_codes ?? [];
    if (needsPremise) scope.premise_id = (values.premise_id ?? '').trim();
    // The request's marker is replaced by the real account + premise.
    delete scope.invited_account;
    if (values.provider === 'daikin') {
      const groups = (values.outdoor_units ?? []).filter((g) => g?.length >= 2);
      if (groups.length) scope.outdoor_units = groups;
      else delete scope.outdoor_units;
    }
    save.mutate({
      home: homeId,
      provider: values.provider,
      account: values.account,
      enabled: Boolean(values.enabled),
      scope,
    });
  };

  // A plant already linked to another home can't be picked (eq-hub refuses it
  // too); this home's own plants stay selectable.
  const stationOptions = (stations.data?.stations ?? []).map((s) => {
    const elsewhere = s.linked_home && s.linked_home.id !== homeId;
    const label = `${s.name || s.code} (${s.code})`;
    return {
      value: s.code,
      label: elsewhere ? `${label} — Linked to ${s.linked_home.name || s.linked_home.id}` : label,
      disabled: Boolean(elsewhere),
    };
  });
  // Keep already-saved codes selectable even if the account no longer lists them.
  for (const code of connection?.scope?.station_codes ?? []) {
    if (!stationOptions.some((o) => o.value === code)) stationOptions.push({ value: code, label: code });
  }

  return (
    <Modal
      open={open}
      title={completing ? `Connect request — ${connection.home_name || connection.home}` : editing ? 'Edit connection' : 'New connection'}
      okText="Save"
      confirmLoading={save.isPending}
      onOk={() => form.submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      {save.isError && <Alert type="error" showIcon message={save.error.message} style={{ marginBottom: 16 }} />}
      {provider === 'sp_digital' && !(connection?.scope?.invited_account || sharedAccount(accounts, 'sp_digital')) && (
        <Alert
          type="warning"
          showIcon
          message="No current SP login"
          description="Add a shared SP Digital account with an invite email under Accounts first (or wait for accounts to load)."
          style={{ marginBottom: 16 }}
        />
      )}
      {completing && provider !== 'sp_digital' && !defaultAccount && (
        <Alert
          type="warning"
          showIcon
          message="No single shared account found"
          description="Couldn't pick Equilux's shared account for this provider (accounts not loaded, none, or more than one). Choose it below."
          style={{ marginBottom: 16 }}
        />
      )}
      <Form form={form} layout="vertical" onFinish={onFinish}>
        <Form.Item name="provider" label="Provider" rules={[{ required: true }]}>
          <Select
            disabled={completing}
            options={PROVIDERS}
            onChange={(v) =>
              form.setFieldsValue({
                account: v === 'sp_digital' ? sharedAccount(accounts, v) : undefined,
                station_codes: [],
              })
            }
          />
        </Form.Item>
        <Form.Item name="account" label="Account" rules={[{ required: true }]}>
          <Select
            // SP Digital goes on the current SP login — the one owners invite.
            disabled={provider === 'sp_digital'}
            placeholder="Pick an account"
            options={accounts
              .filter((a) => a.provider === provider)
              .map((a) => ({ value: a.id, label: `${a.label}${a.aggregated ? ' (aggregated)' : ''}` }))}
            onChange={() => form.setFieldValue('station_codes', [])}
          />
        </Form.Item>
        {needsStations && (
          <>
            {stations.isError && (
              <Alert
                type="error"
                showIcon
                message="Couldn't load this account's plants"
                description={stations.error.message}
                style={{ marginBottom: 16 }}
              />
            )}
            <Form.Item
              name="station_codes"
              label="Stations (plants) for this home"
              rules={[{ required: true, type: 'array', min: 1, message: 'Pick at least one station — an aggregated account must be scoped.' }]}
            >
              <Select mode="multiple" loading={stations.isLoading} options={stationOptions} optionFilterProp="label" />
            </Form.Item>
          </>
        )}
        {needsPremise && (
          <>
            {premises.isError && (
              <Alert
                type="error"
                showIcon
                message="Couldn't load the SP login's premises"
                description={premises.error.message}
                style={{ marginBottom: 16 }}
              />
            )}
            <Form.Item
              name="premise_id"
              label="SP premise for this home"
              extra={
                matched.length > 1
                  ? 'More than one premise matches this home — check the address.'
                  : 'Premises shared with the SP login and not yet linked to a home.'
              }
              rules={[{ required: true, message: 'Pick the premise — a shared SP login must be scoped.' }]}
            >
              <Select
                loading={premises.isLoading}
                optionFilterProp="label"
                showSearch
                options={premiseChoices.map((p) => ({
                  value: p.id,
                  label: `${p.address || 'No address'} (${p.id})${p.match?.length ? ` — matches ${p.match.map((m) => (m === 'postal_code' ? 'postal code' : 'owner email')).join(' + ')}` : ''}`,
                }))}
                notFoundContent={premises.isLoading ? 'Loading…' : 'No unlinked premises — has the owner shared their home?'}
              />
            </Form.Item>
            {chosenPremise && !chosenPremise.full_access && (
              <Alert type="warning" showIcon style={{ marginBottom: 16 }}
                message="The SP login doesn't have Full access to this premise"
                description="Usage may be hidden. Ask the owner to change the share to Full access in the SP app." />
            )}
            {chosenPremise && !chosenPremise.smart_meter && (
              <Alert type="warning" showIcon style={{ marginBottom: 16 }}
                message="No smart meter on this premise"
                description="eq-ai reads SP's half-hourly smart-meter data, so this home won't get readings." />
            )}
          </>
        )}
        {provider === 'daikin' && <OutdoorUnitsField homeId={homeId} open={open} />}
        <Form.Item name="enabled" label="Enabled" valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ConnectionsSection({ accounts }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [homeId, setHomeId] = useState('');
  const [draft, setDraft] = useState('');
  const [modal, setModal] = useState({ open: false, connection: null });

  useEffect(() => {
    let prefs = {};
    try {
      prefs = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
    } catch {
      prefs = {};
    }
    const initial = prefs.homeId || process.env.NEXT_PUBLIC_DEFAULT_HOME_ID || '';
    setHomeId(initial);
    setDraft(initial);
  }, []);

  const connections = useQuery({
    queryKey: ['provider-connections', homeId],
    queryFn: () => fetchJson(`${CONNECTIONS_URL}?home=${encodeURIComponent(homeId)}`),
    enabled: Boolean(homeId),
  });

  const remove = useMutation({
    mutationFn: (id) => mutateJson(`${CONNECTIONS_URL}/${id}?home=${encodeURIComponent(homeId)}`, 'DELETE'),
    onSuccess: () => {
      message.success('Connection deleted');
      queryClient.invalidateQueries({ queryKey: ['provider-connections', homeId] });
      queryClient.invalidateQueries({ queryKey: ['requested-connections'] });
    },
    onError: (e) => message.error(e.message),
  });

  const accountLabel = (c) =>
    c.account_label ?? accounts.find((a) => a.id === c.account)?.label ?? (c.account ? c.account : '—');

  const columns = [
    { title: 'Provider', dataIndex: 'provider', render: (p) => PROVIDER_LABELS[p] ?? p },
    {
      title: 'Account',
      key: 'account',
      render: (_, c) => (
        <Space size={4}>
          {accountLabel(c)}
          {c.aggregated && <Tag color="purple">Aggregated</Tag>}
        </Space>
      ),
    },
    { title: 'Status', dataIndex: 'status', render: (s) => <Tag color={STATUS_COLORS[s]}>{s}</Tag> },
    {
      title: 'Scope',
      key: 'scope',
      render: (_, c) => {
        if (c.provider === 'daikin') {
          const n = outdoorUnits([c]).length;
          return n ? `${n} shared outdoor unit${n > 1 ? 's' : ''}` : <Text type="secondary">no shared outdoor units</Text>;
        }
        if (c.scope?.premise_id) return `Premise ${c.scope.premise_id}`;
        return (c.scope?.station_codes ?? []).join(', ') || <Text type="secondary">—</Text>;
      },
    },
    { title: 'Enabled', dataIndex: 'enabled', render: (v) => (v === false ? <Tag>Off</Tag> : <Tag color="green">On</Tag>) },
    {
      title: 'Last synced',
      dataIndex: 'last_synced',
      render: (v) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : <Text type="secondary">never</Text>),
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, c) =>
        // Older SP rows hold their own login in eq-ai and aren't managed here.
        c.provider === 'sp_digital' && !c.account && c.status !== 'requested' ? (
          <Text type="secondary">Read-only</Text>
        ) : (
          <Space>
            <Button size="small" onClick={() => setModal({ open: true, connection: c })}>
              Edit
            </Button>
            <Popconfirm
              title="Delete this connection?"
              description="Polling stops and eq-ai drops its connection row."
              onConfirm={() => remove.mutate(c.id)}
            >
              <Button size="small" danger loading={remove.isPending && remove.variables === c.id}>
                Delete
              </Button>
            </Popconfirm>
          </Space>
        ),
    },
  ];

  return (
    <Card
      title="Home connections"
      extra={
        <Button type="primary" disabled={!homeId} onClick={() => setModal({ open: true, connection: null })}>
          New connection
        </Button>
      }
    >
      <Space style={{ marginBottom: 16 }}>
        <Input.Search
          placeholder="Home id"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onSearch={(v) => setHomeId(v.trim())}
          enterButton="Load"
          style={{ width: 420, maxWidth: '100%' }}
        />
      </Space>
      {connections.isError && <Alert type="error" showIcon message={connections.error.message} style={{ marginBottom: 16 }} />}
      <Table
        rowKey="id"
        size="small"
        loading={connections.isLoading && Boolean(homeId)}
        dataSource={rows(connections.data)}
        columns={columns}
        pagination={false}
        locale={{ emptyText: homeId ? 'No connections for this home' : 'Enter a home id' }}
        scroll={{ x: true }}
      />
      <ConnectionModal
        open={modal.open}
        connection={modal.connection}
        homeId={homeId}
        accounts={accounts}
        onClose={() => setModal({ open: false, connection: null })}
      />
    </Card>
  );
}

export default function ConnectionsPage() {
  const accounts = useQuery({
    queryKey: ['provider-accounts'],
    queryFn: () => fetchJson(ACCOUNTS_URL),
  });

  return (
    <App>
      <Space direction="vertical" size={24} style={{ width: '100%' }}>
        <div>
          <Title level={3} style={{ marginBottom: 4 }}>
            Provider connections
          </Title>
          <Text type="secondary">
            Accounts hold vendor credentials (stored encrypted in eq-ai, never in eq-hub). An aggregated
            account is shared across homes; each home connection picks its stations (FusionSolar) or premise (SP
            Digital). Older SP Digital rows without an account are read-only.
          </Text>
        </div>
        <RequestedConnectionsSection accounts={rows(accounts.data)} />
        <AccountsSection accounts={accounts} />
        <ConnectionsSection accounts={rows(accounts.data)} />
      </Space>
    </App>
  );
}
