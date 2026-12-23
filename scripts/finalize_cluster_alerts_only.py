# -*- coding: utf-8 -*-
"""聚类收敛为"仅服务预警"迁移（接在 add_r8_cluster_keys.py 之后）：
- 移除效果板档位散点卡死键 chart.cluster_scatter / .note / .migrated（每语言 -3 → 671 键）；
- 改写 brief.action.R9：去掉"散点档位标注"引用（散点卡已移除），改为"档位变化与特征明细"。
运行：uv run python scripts/finalize_cluster_alerts_only.py（幂等）。"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
I18N = ROOT / "frontend" / "i18n"

DROP = ("chart.cluster_scatter", "chart.cluster_scatter.note", "chart.cluster_scatter.migrated")

R9_ACTION = {
    "zh-CN": "核对档位变化与特征明细，确认是否成本/回收/口碑组合恶化；必要时干预资源或定价。",
    "en": "Review the tier change and feature detail; confirm combined cost/payback/sentiment deterioration; intervene on resources or pricing if needed.",
    "es": "Revise el cambio de nivel y el detalle de características; confirme el deterioro combinado de coste/retorno/opinión; intervenga en recursos o precios si es necesario.",
    "fr": "Examiner le changement de palier et le détail des caractéristiques ; confirmer la détérioration combinée coût/retour/opinion ; intervenir sur les ressources ou les prix si nécessaire.",
    "pt": "Revise a mudança de nível e o detalhe das características; confirme a deterioração combinada de custo/retorno/opinião; intervenha em recursos ou preços se necessário.",
    "ar": "راجع تغيّر المستوى وتفاصيل الميزات؛ تأكد من التدهور المركب في التكلفة/العائد/السمعة؛ تدخل في الموارد أو التسعير عند الحاجة.",
    "th": "ดูการเปลี่ยนระดับและรายละเอียดคุณลักษณะ ยืนยันการเสื่อมถอยร่วมของต้นทุน/การคืนทุน/เสียงตอบรับ แทรกแซงทรัพยากรหรือราคาหากจำเป็น",
    "vi": "Xem thay đổi bậc và chi tiết đặc trưng; xác nhận suy giảm kết hợp chi phí/thu hồi/danh tiếng; can thiệp nguồn lực hoặc định giá nếu cần.",
    "id": "Tinjau perubahan tingkat dan detail fitur; konfirmasi penurunan gabungan biaya/pengembalian/reputasi; intervensi sumber daya atau harga bila perlu.",
}

for lc, action in R9_ACTION.items():
    p = I18N / f"{lc}.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    for k in DROP:
        d.pop(k, None)
    d["brief.action.R9"] = action
    p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{lc}: {len(d)} keys")
print("cluster alerts-only i18n finalize done")
