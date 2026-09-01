# Glowmit

Replay a public GitHub repository’s history from its first commit to its latest, and watch branches split and merge as glowing paths.

## 로컬 실행

Node.js 22 이상과 Git이 필요합니다. 이 폴더에서 실행합니다.

```sh
npm start
```

- [Glowmit 열기](http://127.0.0.1:4173/)에서 공개 GitHub 레포 링크를 붙여넣습니다.
- [발표용 데모](http://127.0.0.1:4173/?demo=1)는 이력 수집 없이 바로 재생할 수 있습니다.
- `npm run check`로 문법, 주소 처리, 커밋 그래프와 시간 탐색을 확인합니다.

서버는 GitHub에서 커밋을 부분 복제하고 기본 브랜치·브랜치·태그에서 도달할 수 있는 커밋 이력을 읽습니다. 이 프로세스는 100,000개까지 지원하며 요청에 최대 크기와 시간이 적용됩니다. GitHub 활동, PR, 프로필 사진의 표시 범위는 API에 남은 공개 기록과 요청 한도에 따릅니다. 필요하면 서버 환경 변수 `GITHUB_TOKEN`을 설정해 활동과 PR의 조회 여유를 늘릴 수 있습니다.

기본 서버 주소는 루프백입니다. 실행하는 환경에 맞게 `HOST`와 `PORT`를 설정할 수 있습니다.

## 구현 문서

- [화면·연출·데이터 구현 명세](docs/IMPLEMENTATION_SPEC.md)
- [Codex 작업 지침](AGENTS.md)
