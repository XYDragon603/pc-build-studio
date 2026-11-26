// 必需附件的候选型号（2.2.3 集成）：来自数据研究方 NEW_COMPONENTS（codex/v2.2.3-research @ 3b0a634），只有厂商规格，
// 没有已核实的国内结算报价（PRICE_RESEARCH.verified_checkout_quotes = 0），因此只作为“可选购型号”展示，价格仍用估算区间。
// 目录没有风扇 / 集线器类别，不进入配件库与自动选件。纯数据模块（浏览器与 Node 共用，不读文件）。
export const ACCESSORY_CANDIDATES = {
  fan120: [{ model: 'ARCTIC P12 PWM PST Black', sku: 'ACFAN00120A', sizeMm: 120, thicknessMm: 25, connector: '4-pin PWM（带 PST 串接口）', sourceUrl: 'https://www.arctic.de/en/P12-PWM-PST/ACFAN00120A', priceStatus: 'no-verified-quote' }],
  fan140: [{ model: 'ARCTIC P14 PWM PST Black', sku: 'ACFAN00125A', sizeMm: 140, thicknessMm: 27, connector: '4-pin PWM（带 PST 串接口）', sourceUrl: 'https://www.arctic.de/en/P14-PWM-PST/ACFAN00125A/', priceStatus: 'no-verified-quote' }],
  fanHub: [{ model: 'DeepCool FH-10', sku: 'DP-F10PWM-HUB', ports: 10, power: 'SATA 供电', note: 'PWM 同步，FAN1 回报转速；三针风扇不能获得 PWM 调速', sourceUrl: 'https://cn.deepcool.com/products/Accessories/accessories/FH-10-Port-PWM-Fan-Hub/2021/8476.shtml', priceStatus: 'no-verified-quote' }],
  fanSplitter: [{ model: 'Noctua NA-SYC1', sku: 'NA-SYC1', note: '1×4-pin PWM 分两路；两个风扇含启动电流须在主板风扇口额定值内', sourceUrl: 'https://www.noctua.at/en/products/na-syc1/specifications', priceStatus: 'no-verified-quote' }],
};
