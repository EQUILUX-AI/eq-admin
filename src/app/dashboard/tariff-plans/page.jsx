'use client';

import {
  Alert, App, Button, Card, Checkbox, DatePicker, Drawer, Form, Input, InputNumber, Modal,
  Popconfirm, Select, Space, Switch, Table, Tag, Typography,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState } from 'react';

import { fetchJson, mutateJson } from '@/lib/api';

const { Title, Text } = Typography;

const PLANS_URL = '/api/hub/admin/tariff-plans';

/** A rate to 4 decimals; columns say whether it is before or incl. tax. */
const money = (v, currency) => (v == null ? '—' : `${currency} ${Number(v).toFixed(4)}`);

/** Form values -> the rate fields eq-hub forwards (tax typed as a percentage). */
function rateFields(v) {
  return {
    effective_from: v.effective_from.format('YYYY-MM-DD'),
    currency: v.currency.toUpperCase(),
    import_rate: v.import_rate,
    export_rate: v.export_rate,
    fixed_charge: v.fixed_charge ?? 0,
    fixed_charge_period: v.fixed_charge_period,
    tax_rate: (v.tax_pct ?? 0) / 100,
  };
}

/** The rate inputs shared by "New plan" and "New rates from a date". */
function RateInputs() {
  const number = { min: 0, step: 0.0001, style: { width: '100%' } };
  const from = Form.useWatch('effective_from', Form.useFormInstance());
  const past = from && from.isBefore(dayjs(), 'day');
  return (
    <>
      <Form.Item name="effective_from" label="Rates start on" rules={[{ required: true }]}
        extra="Homes on the plan are priced with these rates from this day. Earlier days keep the rates they had.">
        <DatePicker style={{ width: '100%' }} />
      </Form.Item>
      {past ? (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }}
          message="This date is in the past"
          description="Every home on the plan is re-priced from that day: past figures in the app change. Use it only to correct wrong rates." />
      ) : null}
      <Space.Compact block>
        <Form.Item name="currency" label="Currency" rules={[{ required: true, len: 3 }]} style={{ width: 120 }}>
          <Input placeholder="SGD" />
        </Form.Item>
        <Form.Item name="import_rate" label="Import, per kWh before tax" rules={[{ required: true }]} style={{ flex: 1 }}>
          <InputNumber {...number} placeholder="0.2859" />
        </Form.Item>
        <Form.Item name="export_rate" label="Export credit, per kWh" rules={[{ required: true }]} style={{ flex: 1 }}>
          <InputNumber {...number} placeholder="0.2249" />
        </Form.Item>
      </Space.Compact>
      <Space.Compact block>
        <Form.Item name="fixed_charge" label="Fixed charge, before tax" style={{ flex: 1 }}>
          <InputNumber {...number} placeholder="0" />
        </Form.Item>
        <Form.Item name="fixed_charge_period" label="Per" style={{ width: 120 }}>
          <Select options={[{ value: 'month', label: 'Month' }, { value: 'day', label: 'Day' }]} />
        </Form.Item>
        <Form.Item name="tax_pct" label="Tax (%)" style={{ width: 120 }}
          extra="On import and the fixed charge, not exports.">
          <InputNumber min={0} max={100} step={1} style={{ width: '100%' }} placeholder="9" />
        </Form.Item>
      </Space.Compact>
    </>
  );
}

/** Starting rate values: the plan's current ones, or SG's usual shape. */
function rateDefaults(rates) {
  return {
    effective_from: dayjs(),
    currency: rates?.currency ?? 'SGD',
    import_rate: rates?.import_rate,
    export_rate: rates?.export_rate,
    fixed_charge: rates?.fixed_charge ?? 0,
    fixed_charge_period: rates?.fixed_charge_period ?? 'month',
    tax_pct: rates ? Math.round(rates.tax_rate * 10000) / 100 : 9,
  };
}

/** Tariff plans: what an owner picks from in the app (Home settings ->
 *  Electricity plan). Each plan's rates are dated, so a price change is "new
 *  rates from a day" and past days never re-price. */
export default function TariffPlansPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const plans = useQuery({ queryKey: ['tariff-plans'], queryFn: () => fetchJson(PLANS_URL) });
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState(null);
  const open = (plans.data ?? []).find((p) => p.id === openId);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['tariff-plans'] });
  const onError = (e) => message.error(e.message);
  const update = useMutation({
    mutationFn: ({ id, ...body }) => mutateJson(`${PLANS_URL}/${id}`, 'PATCH', body),
    onSuccess: () => { message.success('Plan saved'); refresh(); },
    onError,
  });

  const columns = [
    {
      title: 'Plan',
      render: (_, p) => (
        <Space direction="vertical" size={0}>
          <a onClick={() => setOpenId(p.id)}>{p.name}</a>
          {p.description ? <Text type="secondary">{p.description}</Text> : null}
        </Space>
      ),
    },
    { title: 'Country', dataIndex: 'country' },
    {
      title: 'Status',
      render: (_, p) => (
        <Space size={4} wrap>
          {p.is_default ? <Tag color="blue">Default</Tag> : null}
          {p.offered ? <Tag color="green">Offered</Tag> : <Tag>Hidden</Tag>}
          {p.source ? <Tag>Automatic</Tag> : null}
        </Space>
      ),
    },
    { title: 'Import incl. tax', render: (_, p) => money(p.rates?.import_rate_incl_tax, p.rates?.currency) },
    { title: 'Export', render: (_, p) => money(p.rates?.export_rate, p.rates?.currency) },
    {
      title: 'Fixed incl. tax',
      render: (_, p) => (p.rates?.fixed_charge
        ? `${money(p.rates.fixed_charge_incl_tax, p.rates.currency)} / ${p.rates.fixed_charge_period}`
        : '—'),
    },
    { title: 'Since', render: (_, p) => (p.rates ? dayjs(p.rates.effective_from).format('D MMM YYYY') : 'Not started') },
    { title: 'Homes', dataIndex: 'homes', align: 'right' },
  ];

  return (
    <Card>
      <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <Title level={4} style={{ margin: 0 }}>Tariff plans</Title>
          <Text type="secondary">
            The plans an owner picks from in the app. Homes that never picked one are priced with their country&apos;s default.
            &quot;Homes&quot; counts homes that picked the plan.
          </Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New plan</Button>
      </Space>
      {plans.isError ? (
        <Alert type="error" showIcon style={{ marginBottom: 16 }} message="Couldn't load the plans" description={plans.error.message} />
      ) : null}
      <Table rowKey="id" loading={plans.isLoading} dataSource={plans.data ?? []} columns={columns} pagination={false} />
      {creating ? <NewPlanModal onClose={() => setCreating(false)} onSaved={refresh} /> : null}
      {open ? (
        <PlanDrawer
          plan={open}
          countryHasDefault={(plans.data ?? []).some((p) => p.country === open.country && p.is_default)}
          onClose={() => setOpenId(null)}
          update={update}
          onSaved={refresh}
        />
      ) : null}
    </Card>
  );
}

function NewPlanModal({ onClose, onSaved }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const create = useMutation({
    mutationFn: (v) => mutateJson(PLANS_URL, 'POST', {
      country: v.country.toUpperCase(),
      name: v.name,
      description: v.description ?? '',
      is_default: Boolean(v.is_default),
      ...rateFields(v),
    }),
    onSuccess: () => { message.success('Plan created'); onSaved(); onClose(); },
    onError: (e) => message.error(e.message),
  });
  return (
    <Modal open title="New tariff plan" width={640} onCancel={onClose} okText="Create plan"
      confirmLoading={create.isPending} onOk={() => form.submit()}>
      <Form form={form} layout="vertical" initialValues={{ country: 'SG', ...rateDefaults(null) }}
        onFinish={create.mutate}>
        <Space.Compact block>
          <Form.Item name="country" label="Country" rules={[{ required: true, len: 2 }]} style={{ width: 120 }}>
            <Input placeholder="SG" />
          </Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true }]} style={{ flex: 1 }}>
            <Input placeholder="Geneco – Fixed 24 months" />
          </Form.Item>
        </Space.Compact>
        <Form.Item name="description" label="One line for the app">
          <Input placeholder="Fixed price for 24 months" />
        </Form.Item>
        <RateInputs />
        <Form.Item name="is_default" valuePropName="checked"
          extra="Only for a country with no default yet. Homes that never picked a plan are priced with it, past days included, and it can't be changed later.">
          <Checkbox>Make it the country&apos;s default</Checkbox>
        </Form.Item>
      </Form>
    </Modal>
  );
}

function PlanDrawer({ plan, countryHasDefault, onClose, update, onSaved }) {
  const { message } = App.useApp();
  const [details] = Form.useForm();
  const [rates] = Form.useForm();
  const addRates = useMutation({
    mutationFn: (v) => mutateJson(`${PLANS_URL}/${plan.id}/rates`, 'POST', rateFields(v)),
    onSuccess: () => { message.success('Rates saved'); onSaved(); },
    onError: (e) => message.error(e.message),
  });
  const save = (body) => update.mutate({ id: plan.id, ...body });
  const revisionColumns = [
    { title: 'From', dataIndex: 'effective_from', render: (v) => dayjs(v).format('D MMM YYYY') },
    { title: 'Import before tax', render: (_, r) => money(r.import_rate, r.currency) },
    { title: 'Export', render: (_, r) => money(r.export_rate, r.currency) },
    { title: 'Fixed before tax', render: (_, r) => (r.fixed_charge ? `${money(r.fixed_charge, r.currency)} / ${r.fixed_charge_period}` : '—') },
    { title: 'Tax', render: (_, r) => `${Math.round(r.tax_rate * 10000) / 100}%` },
  ];

  return (
    <Drawer open width={720} title={plan.name} onClose={onClose} destroyOnClose>
      <Form form={details} layout="vertical" key={plan.id}
        initialValues={{ name: plan.name, description: plan.description }}
        onFinish={(v) => save({ name: v.name, description: v.description ?? '' })}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="description" label="One line for the app"><Input /></Form.Item>
        <Space style={{ marginBottom: 24 }} wrap>
          <Button htmlType="submit" loading={update.isPending}>Save details</Button>
          <Space>
            <Switch checked={plan.offered} disabled={plan.is_default} loading={update.isPending}
              onChange={(offered) => save({ offered })} />
            <Text>{plan.is_default ? 'Offered (the default always is)' : 'Offered in the app'}</Text>
          </Space>
          {plan.is_default ? <Tag color="blue">Default for {plan.country}</Tag> : null}
          {/* The default is set once: homes that never picked are priced with it on
              every day, so moving it would re-price their past. */}
          {!plan.is_default && !countryHasDefault ? (
            <Popconfirm
              title={`Make this ${plan.country}'s default?`}
              description="Homes that never picked a plan are priced with it, past days included. It can't be changed later."
              onConfirm={() => save({ is_default: true, offered: true })}
            >
              <Button>Make default</Button>
            </Popconfirm>
          ) : null}
        </Space>
      </Form>

      <Title level={5}>Rates</Title>
      <Table rowKey="id" size="small" dataSource={plan.revisions} columns={revisionColumns} pagination={false}
        style={{ marginBottom: 24 }} />

      {plan.source ? (
        <Text type="secondary">Updated automatically from SP Group&apos;s tariff page each quarter.</Text>
      ) : (
        <>
          <Title level={5}>New rates</Title>
          <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
            Rates starting on a day that already has rates replace them (a correction).
          </Text>
          <Form form={rates} layout="vertical" key={`rates-${plan.id}`}
            initialValues={rateDefaults(plan.rates)} onFinish={addRates.mutate}>
            <RateInputs />
            <Button type="primary" htmlType="submit" loading={addRates.isPending}>Save rates</Button>
          </Form>
        </>
      )}
    </Drawer>
  );
}
