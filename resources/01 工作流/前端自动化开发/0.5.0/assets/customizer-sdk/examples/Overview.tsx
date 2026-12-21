import * as React from 'react';
import { DataTable, FilterForm, MetricCard, TrendChart, TextBlock, type RowId } from '@visual-customizer/widgets-react';
import '@visual-customizer/widgets-react/styles.css';
import './overview.css';

// 示例数据。接入业务页面时由宿主传入记录和查询回调。
const rows = [
  { id: 101, name: '一号泵', group: '东区' },
  { id: 102, name: '一号泵', group: '西区' },
  { id: 103, name: '二号泵', group: '东区' },
];
const columns = [{ key: 'name', label: '设备名称' }, { key: 'group', label: '区域' }];
const fields = [{ id: 'group', label: '按区域查询' }];
const points = [{ label: '周一', value: 12 }, { label: '周二', value: 18 }, { label: '周三', value: 15 }];

export default function Overview() {
  const [group, setGroup] = React.useState('');
  const [keys, setKeys] = React.useState<RowId[]>([]);
  const list = rows.filter(row => row.group.includes(group));
  return <main className="vc-example">
    <h1>设备概览 · 示例数据</h1>
    <MetricCard title="当前设备" value={list.length} unit="台" />
    <TrendChart title="运行趋势" points={points} />
    <FilterForm title="区域筛选" fields={fields} onSubmit={values => {
      setGroup(values.group.trim());
      setKeys([]);
    }} />
    <DataTable title="设备列表" rows={list} columns={columns} rowKey="id" selectedKeys={keys} onSelectionChange={setKeys} />
    <TextBlock title="选择结果" text={keys.join('、') || '尚未选择'} />
  </main>;
}
