// *************************************************************************/
// Extracted from new.html lines 3054-3313.

/*************************************************************************
 * 6. TYPST SCOPE & COLOR-SPACE EVALUATOR (RGB, Luma, Oklch, CMYK, Named)
 *************************************************************************/
var TypstScopeEvaluator = {
  namedColors: {
    black: '#000000', white: '#ffffff', red: '#ff4136', blue: '#0074d9',
    green: '#2ecc40', gray: '#aaaaaa', silver: '#dddddd', navy: '#001f3f',
    aqua: '#7fdbff', teal: '#39cccc', olive: '#3d9970', lime: '#01ff70',
    yellow: '#ffdc00', orange: '#ff851b', maroon: '#85144b', fuchsia: '#f012be',
    purple: '#b10dc9'
  },

  createScope: function() {
    var vars = {};
    var names = Object.keys(this.namedColors);
    for (var i = 0; i < names.length; i++) {
      var k = names[i];
      vars[k] = this.parseHexColor(this.namedColors[k]);
    }
    return {
      vars: vars,
      fns: {},
      setRules: {
        par: {},
        text: {},
        page: {},
        heading: {}
      }
    };
  },
  rgbToHex: function(r, g, b) {
    var toHex = function(n) {
      var h = Math.max(0, Math.min(255, Math.round(n || 0))).toString(16);
      return h.length === 1 ? '0' + h : h;
    };
    return '#' + toHex(r) + toHex(g) + toHex(b);
  },

  parseHexColor: function(hex) {
    var clean = String(hex || '').replace(/^#/, '').trim();
    var r = 0, g = 0, b = 0, a = 1;
    if (clean.length === 3 || clean.length === 4) {
      r = parseInt(clean[0] + clean[0], 16);
      g = parseInt(clean[1] + clean[1], 16);
      b = parseInt(clean[2] + clean[2], 16);
      if (clean.length === 4) a = +(parseInt(clean[3] + clean[3], 16) / 255).toFixed(3);
    } else if (clean.length >= 6) {
      r = parseInt(clean.slice(0, 2), 16);
      g = parseInt(clean.slice(2, 4), 16);
      b = parseInt(clean.slice(4, 6), 16);
      if (clean.length === 8) a = +(parseInt(clean.slice(6, 8), 16) / 255).toFixed(3);
    }
    return {
      type: 'color',
      r: r || 0, g: g || 0, b: b || 0, a: isNaN(a) ? 1 : a,
      hex: this.rgbToHex(r, g, b),
      css: a < 1 ? 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')' : 'rgb(' + r + ', ' + g + ', ' + b + ')'
    };
  },

  isTruthy: function(valObj) {
    if (!valObj) return false;
    if (valObj.type === 'boolean') return !!valObj.value;
    if (valObj.value === false || valObj.value === 'false' || valObj.value === 'none' || valObj.value === 0 || valObj.value === '0') return false;
    return Boolean(valObj.value !== undefined ? valObj.value : valObj.css);
  },

  evalCondition: function(condStr, scope) {
    var c = String(condStr || '').trim();
    if (!c) return false;
    if (c.indexOf('not ') === 0) {
      return !this.evalCondition(c.slice(4), scope);
    }
    var cmpMatch = c.match(/^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
    if (cmpMatch) {
      var left = this.evalExpr(cmpMatch[1], scope);
      var op = cmpMatch[2];
      var right = this.evalExpr(cmpMatch[3], scope);
      var lv = left && left.value !== undefined ? left.value : (left ? left.css : '');
      var rv = right && right.value !== undefined ? right.value : (right ? right.css : '');
      var ln = parseFloat(lv), rn = parseFloat(rv);
      var bothNum = !isNaN(ln) && !isNaN(rn);
      if (op === '==') return bothNum ? ln === rn : String(lv) === String(rv);
      if (op === '!=') return bothNum ? ln !== rn : String(lv) !== String(rv);
      if (op === '>=') return (bothNum ? ln : String(lv)) >= (bothNum ? rn : String(rv));
      if (op === '<=') return (bothNum ? ln : String(lv)) <= (bothNum ? rn : String(rv));
      if (op === '>') return (bothNum ? ln : String(lv)) > (bothNum ? rn : String(rv));
      if (op === '<') return (bothNum ? ln : String(lv)) < (bothNum ? rn : String(rv));
    }
    return this.isTruthy(this.evalExpr(c, scope));
  },

  evalExpr: function(rawExpr, scope) {
    if (!rawExpr) return { type: 'string', value: '', css: '' };
    var expr = rawExpr.trim();

    if (expr === 'true' || expr === 'false') {
      return { type: 'boolean', value: expr === 'true', css: expr };
    }

    // Procedural conditional expression: if cond { branchA } else { branchB }
    var ifMatch = expr.match(/^if\s+([^{]+)\{\s*([\s\S]*?)\s*\}(?:\s*else\s*\{\s*([\s\S]*?)\s*\})?$/);
    if (ifMatch) {
      var condVal = this.evalCondition(ifMatch[1], scope);
      var chosenBranch = condVal ? ifMatch[2] : (ifMatch[3] !== undefined ? ifMatch[3] : '');
      return this.evalExpr(chosenBranch, scope);
    }

    var methodMatch = expr.match(/^(.+?)\.(transparentize|lighten|darken|opacify)\(\s*([^)]+)\s*\)$/);
    if (methodMatch) {
      var baseVal = this.evalExpr(methodMatch[1], scope);
      var method = methodMatch[2];
      var argRaw = parseFloat(methodMatch[3]);
      var ratio = isNaN(argRaw) ? 0 : Math.max(0, Math.min(100, argRaw)) / 100;
      if (baseVal && baseVal.type === 'color') {
        var r = baseVal.r, g = baseVal.g, b = baseVal.b, a = baseVal.a;
        if (method === 'transparentize') a = +(Math.max(0, a * (1 - ratio))).toFixed(3);
        else if (method === 'opacify') a = +(Math.min(1, a + (1 - a) * ratio)).toFixed(3);
        else if (method === 'lighten') {
          r = Math.round(r + (255 - r) * ratio);
          g = Math.round(g + (255 - g) * ratio);
          b = Math.round(b + (255 - b) * ratio);
        } else if (method === 'darken') {
          r = Math.round(r * (1 - ratio));
          g = Math.round(g * (1 - ratio));
          b = Math.round(b * (1 - ratio));
        }
        return {
          type: 'color',
          r: r, g: g, b: b, a: a,
          hex: this.rgbToHex(r, g, b),
          css: a < 1 ? 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')' : 'rgb(' + r + ', ' + g + ', ' + b + ')'
        };
      }
    }

    var rgbHexMatch = expr.match(/^rgb\(\s*["']([^"']+)["']\s*\)$/);
    if (rgbHexMatch) return this.parseHexColor(rgbHexMatch[1]);

    var rgbComponentsMatch = expr.match(/^rgb\(\s*(\d+%?)\s*,\s*(\d+%?)\s*,\s*(\d+%?)(?:\s*,\s*(\d+%?))?\s*\)$/);
    if (rgbComponentsMatch) {
      var parseComp = function(s) {
        return s.endsWith('%') ? Math.round(parseFloat(s) * 2.55) : parseInt(s, 10);
      };
      var rc = parseComp(rgbComponentsMatch[1]);
      var gc = parseComp(rgbComponentsMatch[2]);
      var bc = parseComp(rgbComponentsMatch[3]);
      var ac = rgbComponentsMatch[4]
        ? (rgbComponentsMatch[4].endsWith('%') ? parseFloat(rgbComponentsMatch[4]) / 100 : parseInt(rgbComponentsMatch[4], 10) / 255)
        : 1;
      return {
        type: 'color',
        r: rc, g: gc, b: bc, a: +ac.toFixed(3),
        hex: this.rgbToHex(rc, gc, bc),
        css: ac < 1 ? 'rgba(' + rc + ', ' + gc + ', ' + bc + ', ' + ac.toFixed(3) + ')' : 'rgb(' + rc + ', ' + gc + ', ' + bc + ')'
      };
    }

    var lumaMatch = expr.match(/^luma\(\s*(\d+%?)\s*\)$/);
    if (lumaMatch) {
      var lv = lumaMatch[1].endsWith('%') ? Math.round(parseFloat(lumaMatch[1]) * 2.55) : parseInt(lumaMatch[1], 10);
      return {
        type: 'color',
        r: lv, g: lv, b: lv, a: 1,
        hex: this.rgbToHex(lv, lv, lv),
        css: 'rgb(' + lv + ', ' + lv + ', ' + lv + ')'
      };
    }

    if (expr.indexOf('+') !== -1 && !/^["']/.test(expr)) {
      var parts = expr.split('+');
      var allNumeric = true;
      var numSum = 0;
      var hasColorOrStroke = false;
      var thickness = '1pt';
      var colorCss = '#000000';

      for (var i = 0; i < parts.length; i++) {
        var p = parts[i].trim();
        if (/^-?\d+(?:\.\d+)?$/.test(p)) {
          numSum += parseFloat(p);
        } else {
          allNumeric = false;
          if (/^-?\d+(?:\.\d+)?(?:pt|px|em|mm|cm|in)$/.test(p)) {
            thickness = p;
            hasColorOrStroke = true;
          } else {
            var ev = this.evalExpr(p, scope);
            if (ev && ev.type === 'color') {
              colorCss = ev.css;
              hasColorOrStroke = true;
            }
          }
        }
      }
      if (allNumeric) {
        return { type: 'number', value: String(numSum), css: String(numSum) };
      }
      if (hasColorOrStroke) {
        return { type: 'stroke', thickness: thickness, color: colorCss, css: thickness + ' solid ' + colorCss };
      }
    }

    if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
      var s = expr.slice(1, -1);
      return { type: 'string', value: s, css: s };
    }

    var cleanIdent = expr.replace(/^#/, '');
    if (scope && scope.vars && Object.prototype.hasOwnProperty.call(scope.vars, cleanIdent)) {
      return scope.vars[cleanIdent];
    }

    if (/^-?\d+(?:\.\d+)?(?:pt|px|em|%|mm|cm|in)$/.test(expr)) {
      return { type: 'length', value: expr, css: expr };
    }

    if (/^-?\d+(?:\.\d+)?$/.test(expr)) {
      return { type: 'number', value: expr, css: expr };
    }

    return { type: 'raw', value: expr, css: expr };
  },

  applySetRule: function(targetFn, parsedArgs, scope) {
    if (!scope || !scope.setRules || !targetFn || !parsedArgs) return;
    if (!scope.setRules[targetFn]) scope.setRules[targetFn] = {};
    var rules = scope.setRules[targetFn];
    if (parsedArgs._namedList) {
      for (var i = 0; i < parsedArgs._namedList.length; i++) {
        var nm = parsedArgs._namedList[i];
        rules[nm.key] = this.evalExpr(nm.valRaw, scope);
      }
    }
    if (targetFn === 'align' && parsedArgs._pos && parsedArgs._pos[0]) {
      rules.alignment = parsedArgs._pos[0];
    }
  },

  parseLengthToPt: function(valObjOrStr, refPt) {
    if (!valObjOrStr) return null;
    var raw = typeof valObjOrStr === 'string'
      ? valObjOrStr
      : (valObjOrStr.css || valObjOrStr.value || '');
    var m = String(raw).trim().match(/^(-?\d+(?:\.\d+)?)(pt|mm|cm|in|px|em|%)$/);
    if (!m) return null;
    var n = parseFloat(m[1]);
    var u = m[2];
    if (u === 'pt') return n;
    if (u === 'mm') return n * (72 / 25.4);
    if (u === 'cm') return n * (72 / 2.54);
    if (u === 'in') return n * 72;
    if (u === 'px') return n * 0.75;
    if (u === 'em') return n * 11;
    if (u === '%' && refPt) return (n / 100) * refPt;
    return null;
  },

  resolvePageMetrics: function(scope, defaultWidthPt, defaultHeightPt) {
    var wPt = defaultWidthPt || 595.28;
    var hPt = defaultHeightPt || 841.89;
    var pageRules = (scope && scope.setRules && scope.setRules.page) || {};

    if (pageRules.paper && pageRules.paper.value) {
      var paper = String(pageRules.paper.value).toLowerCase();
      if (paper === 'us-letter') { wPt = 612; hPt = 792; }
      else if (paper === 'a5') { wPt = 419.53; hPt = 595.28; }
      else if (paper === 'legal') { wPt = 612; hPt = 1008; }
      else if (paper === 'a4') { wPt = 595.28; hPt = 841.89; }
    }
    if (pageRules.width) {
      var cw = this.parseLengthToPt(pageRules.width, wPt);
      if (cw && cw > 50) wPt = cw;
    }
    if (pageRules.height) {
      var ch = this.parseLengthToPt(pageRules.height, hPt);
      if (ch && ch > 50) hPt = ch;
    }

    // Typst's `margin: auto` formula: (2.5 / 21) * min(width, height)
    var autoMarginPt = (2.5 / 21) * Math.min(wPt, hPt);
    var mTop = autoMarginPt;
    var mBottom = autoMarginPt;
    var mLeft = autoMarginPt;
    var mRight = autoMarginPt;

    if (pageRules.margin) {
      var mRaw = String(pageRules.margin.value || pageRules.margin.css || '').trim();
      if (mRaw.startsWith('(') && mRaw.endsWith(')')) {
        var inner = mRaw.slice(1, -1);
        var parts = inner.split(',');
        for (var i = 0; i < parts.length; i++) {
          var kv = parts[i].split(':');
          if (kv.length !== 2) continue;
          var k = kv[0].trim();
          var vPt = this.parseLengthToPt(kv[1].trim(), (k === 'x' || k === 'left' || k === 'right') ? wPt : hPt);
          if (vPt === null) continue;
          if (k === 'x') { mLeft = vPt; mRight = vPt; }
          else if (k === 'y') { mTop = vPt; mBottom = vPt; }
          else if (k === 'top') mTop = vPt;
          else if (k === 'bottom') mBottom = vPt;
          else if (k === 'left') mLeft = vPt;
          else if (k === 'right') mRight = vPt;
          else if (k === 'rest') { mTop = vPt; mBottom = vPt; mLeft = vPt; mRight = vPt; }
        }
      } else {
        var uniformPt = this.parseLengthToPt(pageRules.margin, Math.min(wPt, hPt));
        if (uniformPt !== null) {
          mTop = mBottom = mLeft = mRight = uniformPt;
        }
      }
    }

    return {
      widthPt: wPt,
      heightPt: hPt,
      marginTopPt: mTop,
      marginBottomPt: mBottom,
      marginLeftPt: mLeft,
      marginRightPt: mRight,
      contentWidthPt: Math.max(80, wPt - mLeft - mRight),
    };
  },

  parseArgsAndCells: function(argsStr, argsStartOffset, scope) {
    var result = { _pos: [], _cells: [], _quotedStrings: [], _nestedCalls: [], _namedList: [] };
    if (!argsStr || !argsStr.trim()) return result;

    var items = [];
    var depthParen = 0, depthBracket = 0, depthBrace = 0, inQuote = null;
    var itemStart = 0;

    for (var i = 0; i < argsStr.length; i++) {
      var ch = argsStr[i];
      if (inQuote) {
        if (ch === '\\') { i++; continue; }
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '(') depthParen++;
      else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
      else if (ch === '[') depthBracket++;
      else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (ch === '{') depthBrace++;
      else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (ch === ',' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
        items.push({ raw: argsStr.slice(itemStart, i), relStart: itemStart, relEnd: i });
        itemStart = i + 1;
      }
    }
    if (itemStart <= argsStr.length) {
      var tail = argsStr.slice(itemStart);
      if (tail.trim()) items.push({ raw: tail, relStart: itemStart, relEnd: argsStr.length });
    }

    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      var trimmed = it.raw.trim();
      var leadWs = it.raw.indexOf(trimmed);
      var absStart = argsStartOffset + it.relStart + leadWs;
      var absEnd = absStart + trimmed.length;

      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        result._cells.push({
          openBracket: absStart,
          bodyStart: absStart + 1,
          bodyEnd: absEnd - 1,
          closeBracket: absEnd
        });
        continue;
      }

      var colonIdx = -1;
      var dp = 0, db = 0, q = null;
      for (var k = 0; k < trimmed.length; k++) {
        var c = trimmed[k];
        if (q) {
          if (c === '\\') { k++; continue; }
          if (c === q) q = null;
        } else if (c === '"' || c === "'") q = c;
        else if (c === '(') dp++;
        else if (c === ')') dp = Math.max(0, dp - 1);
        else if (c === '[') db++;
        else if (c === ']') db = Math.max(0, db - 1);
        else if (c === ':' && dp === 0 && db === 0) {
          colonIdx = k;
          break;
        }
      }

      if (colonIdx !== -1) {
        var key = trimmed.slice(0, colonIdx).trim();
        var valRaw = trimmed.slice(colonIdx + 1).trim();
        result[key] = this.evalExpr(valRaw, scope);
        result[key + '_raw'] = valRaw;
        result._namedList.push({ key: key, raw: trimmed, valRaw: valRaw });
      } else {
        var ev = this.evalExpr(trimmed, scope);
        ev.absStart = absStart;
        ev.absEnd = absEnd;
        ev.raw = trimmed;
        result._pos.push(ev);

        if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
          result._quotedStrings.push({
            quoteStart: absStart,
            textStart: absStart + 1,
            textEnd: absEnd - 1,
            quoteEnd: absEnd,
            text: trimmed.slice(1, -1)
          });
        }

        var nestedMatch = trimmed.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)\(([\s\S]*)\)$/);
        if (nestedMatch) {
          var nFn = nestedMatch[1];
          var openP = trimmed.indexOf('(');
          var nArgsStart = absStart + openP + 1;
          var nArgsParsed = this.parseArgsAndCells(nestedMatch[2], nArgsStart, scope);
          result._nestedCalls.push({
            fnName: nFn,
            callStart: absStart,
            callEnd: absEnd,
            args: nArgsParsed
          });
        }
      }
    }
    return result;
  }
};

export { TypstScopeEvaluator };
