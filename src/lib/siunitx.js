// The browser preview implements common siunitx v3 defaults. PDF export uses the native package.
import { customLatexRanges } from './customLatex';

export function siunitxPreviewMode(preamble, body = '') {
  if (!preamble.includes('siunitx')) return null;
  let loaded = false;
  let configured = false;
  const setting = /^\\(?:sisetup|DeclareSIUnit|DeclareSIPrefix|DeclareSIPower|DeclareSIQualifier)\b/;
  for (const [start, end] of customLatexRanges(preamble)) {
    const command = preamble.slice(start, end);
    if (setting.test(command)) configured = true;
    const packages = /^\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\]\s*)?\{([^{}]+)\}/.exec(command);
    if (packages?.[2].split(',').some(name => name.trim() === 'siunitx')) {
      loaded = true;
      if (packages[1]) configured = true;
    }
  }
  if (!loaded) return null;
  if (/\\(?:sisetup|DeclareSI)/.test(body)) {
    for (const [start, end] of customLatexRanges(body)) {
      if (setting.test(body.slice(start, end))) return 'source';
    }
  }
  return configured ? 'source' : 'default';
}

const prefixes = {
  quecto: 'q', ronto: 'r', yocto: 'y', zepto: 'z', atto: 'a', femto: 'f', pico: 'p',
  nano: 'n', micro: '\\text{µ}', milli: 'm', centi: 'c', deci: 'd', deca: 'da', deka: 'da',
  hecto: 'h', kilo: 'k', mega: 'M', giga: 'G', tera: 'T', peta: 'P', exa: 'E',
  zetta: 'Z', yotta: 'Y', ronna: 'R', quetta: 'Q',
  kibi: 'Ki', mebi: 'Mi', gibi: 'Gi', tebi: 'Ti', pebi: 'Pi', exbi: 'Ei', zebi: 'Zi', yobi: 'Yi',
};

const units = {
  metre: 'm', meter: 'm', kilogram: 'kg', gram: 'g', second: 's', ampere: 'A',
  kelvin: 'K', mole: 'mol', candela: 'cd', radian: 'rad', steradian: 'sr', hertz: 'Hz',
  newton: 'N', pascal: 'Pa', joule: 'J', watt: 'W', coulomb: 'C', volt: 'V', farad: 'F',
  ohm: '\\Omega', siemens: 'S', weber: 'Wb', tesla: 'T', henry: 'H', lumen: 'lm',
  lux: 'lx', becquerel: 'Bq', gray: 'Gy', sievert: 'Sv', katal: 'kat', minute: 'min',
  hour: 'h', day: 'd', litre: 'L', liter: 'L', tonne: 't', electronvolt: 'eV',
  degreeCelsius: '{}^{\\circ}C', celsius: '{}^{\\circ}C', percent: '\\%',
  astronomicalunit: 'au', bel: 'B', decibel: 'dB', dalton: 'Da', hectare: 'ha', neper: 'Np',
  degree: '{}^{\\circ}', arcminute: '{}^{\\prime}', arcsecond: '{}^{\\prime\\prime}', bit: 'bit', byte: 'B',
};

// siunitx reserves these short control words inside a unit argument.
for (const name of (
  'A fA pA nA uA mA kA Hz mHz kHz MHz GHz THz mol fmol pmol nmol umol mmol kmol V pV nV uV mV kV ' +
  'L hL mL uL g fg pg ng ug mg kg W nW uW mW kW MW GW J uJ mJ kJ eV meV keV MeV GeV TeV kWh ' +
  'm pm nm um mm cm dm km K dB F fF pF nF uF mF H fH pH nH uH mH C nC uC mC T uT mT N mN kN MN ' +
  'Pa kPa MPa GPa mohm kohm Mohm s as fs ps ns us ms'
).split(' ')) units[name] = name.replace(/^u/, prefixes.micro).replace(/ohm$/, '\\Omega');

function numberTex(value) {
  const parts = /^([+-]?)(\d*)(?:[.,](\d*))?(?:[eEdD]([+-]?)(\d+))?$/.exec(value.trim());
  if (!parts || !(parts[2] || parts[3])) return null;
  const [, sign, whole, fraction = '', exponentSign, exponent] = parts;
  let integer = whole.replace(/^0+/, '') || '0';
  if (integer.length >= 5) {
    const first = integer.length % 3 || 3;
    integer = [integer.slice(0, first), ...integer.slice(first).match(/\d{3}/g)].join('\\,');
  }
  const decimal = fraction.length >= 5 ? fraction.match(/\d{1,3}/g).join('\\,') : fraction;
  const power = exponent?.replace(/^0+/, '');
  const negative = sign === '-' && /[1-9]/.test(whole + fraction);
  return (negative ? '-' : '') + integer + (decimal ? '.' + decimal : '')
    + (power ? '\\times 10^{' + (exponentSign === '-' ? '-' : '') + power + '}' : '');
}

function unitTex(value) {
  const unit = value.trim();
  if (/^[A-Za-z]+(?:[./][A-Za-z]+)*$/.test(unit)) return '\\mathrm{' + unit.replaceAll('.', '\\,') + '}';
  const tokens = unit.match(/\\[A-Za-z@]+|\{[+-]?\d+\}|[^\s]/g) || [];
  const factors = [];
  for (let i = 0; i < tokens.length;) {
    const reciprocal = tokens[i] === '\\per';
    if (reciprocal) i++;
    const prefixPower = { '\\square': '2', '\\cubic': '3' }[tokens[i]];
    if (prefixPower) i++;
    let prefix = '';
    if (Object.hasOwn(prefixes, tokens[i]?.slice(1)) && tokens[i].startsWith('\\')) {
      prefix = prefixes[tokens[i++].slice(1)];
    }
    const name = tokens[i++];
    if (!name?.startsWith('\\') || !Object.hasOwn(units, name.slice(1))) return null;
    let power = prefixPower;
    if (!power && ['\\squared', '\\cubed'].includes(tokens[i])) power = tokens[i++] === '\\squared' ? '2' : '3';
    if (!power && tokens[i] === '\\tothe') {
      const exponent = /^\{(-?\d+)\}$/.exec(tokens[++i] || '');
      if (!exponent) return null;
      power = exponent[1];
      i++;
    }
    if (reciprocal) power = power?.startsWith('-') ? power.slice(1) : '-' + (power || '1');
    const symbol = '\\mathrm{' + prefix + units[name.slice(1)] + '}';
    factors.push(symbol + (power ? '^{' + power + '}' : ''));
  }
  return factors.length ? factors.join('\\,') : null;
}

const commandName = /^\\(?:SI|qty|num|si|unit)$/;

function readCommand(source, command, start) {
  // Unit powers may contain one nested group, e.g. \metre\tothe{-4}.
  const argument = /\s*\{((?:[^{}]|\{[^{}]*\})*)\}/y;
  argument.lastIndex = start;
  const first = argument.exec(source);
  if (!first) return null;
  let tex;
  if (command === '\\si' || command === '\\unit') {
    tex = unitTex(first[1]);
  } else {
    tex = numberTex(first[1]);
    if (tex && command !== '\\num') {
      const second = argument.exec(source);
      const unit = second && unitTex(second[1]);
      if (!unit) return null;
      tex += '\\,' + unit;
    }
  }
  return tex ? { tex, end: argument.lastIndex } : null;
}

export function siunitxCommandTex(source) {
  const command = /^\\[A-Za-z@]+/.exec(source)?.[0];
  if (!commandName.test(command)) return null;
  const result = readCommand(source, command, command.length);
  return result?.end === source.length ? result.tex : null;
}

export function siunitxMathTex(source) {
  const tokens = /%[^\r\n]*|\\verb\*?([^\sA-Za-z*])[^\r\n]*?\1|\\(?:[A-Za-z@]+|[\s\S])/g;
  let output = '';
  let offset = 0;
  for (let match; (match = tokens.exec(source));) {
    if (/^\\(?:(?:num|qty|SI)(?:list|product|range)|complex(?:num|qty)|ang|duration|tablenum)$/.test(match[0])) return null;
    if (!commandName.test(match[0])) continue;
    const result = readCommand(source, match[0], tokens.lastIndex);
    if (!result) return null;
    output += source.slice(offset, match.index) + '{' + result.tex + '}';
    offset = tokens.lastIndex = result.end;
  }
  return output + source.slice(offset);
}
