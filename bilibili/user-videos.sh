#!/usr/bin/env bash
# bilibili/user-videos - 获取指定用户的视频列表（支持按收藏/播放/最新排序）
#
# 用法:
#   bb-user-videos <mid> [--order stow|click|pubdate] [--count N]
#
# 示例:
#   bb-user-videos 1532165                          # papi酱, 默认按最新
#   bb-user-videos 1532165 --order stow             # 按收藏排序
#   bb-user-videos 1532165 --order stow --count 10  # 前10个
#   bb-user-videos 1532165 --order click --count 3   # 播放最多的3个

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "$0" 2>/dev/null || realpath "$0" 2>/dev/null || echo "$0")")" && pwd)"
MID=""
ORDER="pubdate"
COUNT=5

while [[ $# -gt 0 ]]; do
  case "$1" in
    --order)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "错误: --order 缺少参数值" >&2
        exit 1
      fi
      ORDER="$2"; shift 2 ;;
    --count)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "错误: --count 缺少参数值" >&2
        exit 1
      fi
      COUNT="$2"; shift 2 ;;
    --help|-h)
      echo "用法: bb-user-videos <mid> [--order stow|click|pubdate] [--count N]"
      echo ""
      echo "排序:"
      echo "  pubdate  最新发布 (默认)"
      echo "  click    最多播放"
      echo "  stow     最多收藏"
      exit 0
      ;;
    *) MID="$1"; shift ;;
  esac
done

if [[ -z "$MID" ]]; then
  echo "错误: 缺少 mid 参数" >&2
  echo "用法: bb-user-videos <mid> [--order stow|click|pubdate] [--count N]" >&2
  exit 1
fi

if [[ ! "$MID" =~ ^[0-9]+$ ]]; then
  echo "错误: 无效的 mid '$MID'，必须为纯数字" >&2
  exit 1
fi

if [[ ! "$COUNT" =~ ^[1-9][0-9]*$ ]]; then
  echo "错误: 无效的 count '$COUNT'，必须为正整数" >&2
  exit 1
fi

ORDER_LABEL=""
case "$ORDER" in
  pubdate) ORDER_LABEL="最新发布" ;;
  click)   ORDER_LABEL="最多播放" ;;
  stow)    ORDER_LABEL="最多收藏" ;;
  *)       echo "错误: 未知排序 '$ORDER'，可选: pubdate, click, stow" >&2; exit 1 ;;
esac

POLL_INTERVAL="${BB_POLL_INTERVAL:-0.25}"

# 1. 导航到用户空间并轮询页面就绪（0.25s 间隔，上限 5s）
bb-browser open "https://space.bilibili.com/${MID}/video" --tab current > /dev/null 2>&1

INITIAL_BVID=""
PAGE_STATE=""
READY_JS="(()=>{const a=document.querySelector('a[href*=\"/video/BV\"]');if(a){const m=(a.getAttribute('href')||'').match(/BV[a-zA-Z0-9]+/);return 'ready:'+(m?m[0]:'1');}const t=(document.body&&document.body.textContent)||'';if(t.includes('还没有投稿')||t.includes('暂无视频')||t.includes('空间主人设置了隐私'))return 'empty';return '';})()"
for ((i=0; i<20; i++)); do
  PAGE_STATE="$(bb-browser eval "$READY_JS" 2>/dev/null || true)"
  case "$PAGE_STATE" in
    *ready:*)
      INITIAL_BVID="$(printf '%s' "$PAGE_STATE" | grep -oE 'BV[a-zA-Z0-9]+' | head -n 1 || true)"
      break
      ;;
    *empty*)
      break
      ;;
  esac
  if (( i < 19 )); then
    sleep "$POLL_INTERVAL"
  fi
done

# 2. 非默认排序时点击排序按钮并轮询更新（0.25s 间隔，上限 3s）
if [[ "$ORDER" != "pubdate" && "$PAGE_STATE" != *empty* ]]; then
  bb-browser eval "document.querySelectorAll('*').forEach(e=>{if(e.children.length===0&&e.textContent.trim()==='${ORDER_LABEL}')e.click()})" > /dev/null 2>&1
  SORT_JS="(()=>{const a=document.querySelector('a[href*=\"/video/BV\"]');const m=a?(a.getAttribute('href')||'').match(/BV[a-zA-Z0-9]+/):null;const first=m?m[0]:'';if(first&&first!=='${INITIAL_BVID}')return 'updated';const active=Array.from(document.querySelectorAll('*')).some(e=>e.children.length===0&&e.textContent.trim()==='${ORDER_LABEL}'&&(String(e.className||'').includes('active')||e.getAttribute('aria-selected')==='true'||(e.parentElement&&String(e.parentElement.className||'').includes('active'))));return active?'active':'';})()"
  for ((i=0; i<12; i++)); do
    SORT_STATE="$(bb-browser eval "$SORT_JS" 2>/dev/null || true)"
    case "$SORT_STATE" in
      *updated*|*active*)
        break
        ;;
    esac
    if (( i < 11 )); then
      sleep "$POLL_INTERVAL"
    fi
  done
fi

# 3. 从 snapshot 提取视频列表
bb-browser snapshot --compact --depth 5 2>&1 | python3 "${SCRIPT_DIR}/_parse_user_videos.py" "$MID" "$ORDER" "$COUNT"
