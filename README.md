# 태성 도서관

사내 도서 대출·반납, 도서 신청, 구매확정과 1인 연간 한도(정가 기준 10만 원) 관리 화면입니다.

- 화면: `index.html` (GitHub Pages로 서비스)
- 데이터: 구글 스프레드시트 「태성 도서관」
- 서버: 구글 Apps Script 웹 앱 (`apps-script/Code.gs`)

## 접속 주소
https://tskimup-dev.github.io/taesung-library/

## Apps Script 코드를 고쳤을 때
1. 스프레드시트 → 확장 프로그램 → Apps Script에 `apps-script/Code.gs` 내용을 붙여넣고 저장
2. 배포 → 배포 관리 → 수정(연필) → 버전: 새 버전 → 배포 (웹 앱 주소는 그대로 유지)

## 웹 앱 주소를 바꿨을 때
`index.html` 안의 `API_URL` 값을 새 주소로 바꿉니다.
