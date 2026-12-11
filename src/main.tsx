import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import SheetSyncView from './components/modules/SheetSyncView.tsx';
import './index.css';

// Cửa sổ riêng "Đồng bộ sheet chuẩn" mở cùng giao diện với địa chỉ #sheet-sync
const isSheetSync = window.location.hash === '#sheet-sync';
createRoot(document.getElementById('root')!).render(isSheetSync ? <SheetSyncView /> : <App />);
