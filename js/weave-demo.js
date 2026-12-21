(function (root) {
  'use strict';

  // Generated with Weave.project.serialize. Keep validation in the regular file opening path.
  const json = String.raw`{
  "format": "weave-project",
  "schemaVersion": 1,
  "project": {
    "name": "菱形斜紋示範"
  },
  "inputs": {
    "source": "1.2.3.4\n2.3.4.5\n3.4.5.6\n4.5.6.7\n5.6.7.8\n1.6.7.8\n1.2.7.8\n1.2.3.8\n1.2.7.8\n1.6.7.8\n5.6.7.8\n4.5.6.7\n3.4.5.6\n2.3.4.5\n\n共14緯一循環",
    "threading": "1.2.3.4.5.6.7.8.7.6.5.4.3.2",
    "title": "菱形斜紋示範"
  },
  "formal": {
    "width": 14,
    "height": 14,
    "shaftCount": 8,
    "title": "菱形斜紋示範",
    "cycle": 14,
    "rows": [
      [
        1,
        2,
        3,
        4
      ],
      [
        2,
        3,
        4,
        5
      ],
      [
        3,
        4,
        5,
        6
      ],
      [
        4,
        5,
        6,
        7
      ],
      [
        5,
        6,
        7,
        8
      ],
      [
        1,
        6,
        7,
        8
      ],
      [
        1,
        2,
        7,
        8
      ],
      [
        1,
        2,
        3,
        8
      ],
      [
        1,
        2,
        7,
        8
      ],
      [
        1,
        6,
        7,
        8
      ],
      [
        5,
        6,
        7,
        8
      ],
      [
        4,
        5,
        6,
        7
      ],
      [
        3,
        4,
        5,
        6
      ],
      [
        2,
        3,
        4,
        5
      ]
    ],
    "thread": [
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      7,
      6,
      5,
      4,
      3,
      2
    ],
    "input": {
      "source": "1.2.3.4\n2.3.4.5\n3.4.5.6\n4.5.6.7\n5.6.7.8\n1.6.7.8\n1.2.7.8\n1.2.3.8\n1.2.7.8\n1.6.7.8\n5.6.7.8\n4.5.6.7\n3.4.5.6\n2.3.4.5\n\n共14緯一循環",
      "threading": "1.2.3.4.5.6.7.8.7.6.5.4.3.2",
      "title": "菱形斜紋示範"
    }
  },
  "drawing": {
    "width": 0,
    "height": 0,
    "marks": [],
    "sizeInput": {
      "warp": "12",
      "weft": "12"
    },
    "settings": {
      "threadMode": "straight",
      "tool": "toggle",
      "inspection": false,
      "markColor": "#ffff00",
      "marksVisible": true,
      "canvasLocked": false
    },
    "rows": null
  },
  "yarn": {
    "warp": {
      "applied": {
        "schemaVersion": 1,
        "cells": [
          {
            "id": "cell-N",
            "yarnCode": "N",
            "count": 1,
            "groupId": "group-1"
          },
          {
            "id": "cell-C",
            "yarnCode": "C",
            "count": 1,
            "groupId": "group-1"
          }
        ],
        "groups": [
          {
            "id": "group-1",
            "repeat": 7
          }
        ],
        "cycleLength": 14
      },
      "draft": {
        "schemaVersion": 1,
        "cells": [
          {
            "id": "cell-N",
            "yarnCode": "N",
            "count": 1,
            "groupId": "group-1"
          },
          {
            "id": "cell-C",
            "yarnCode": "C",
            "count": 1,
            "groupId": "group-1"
          }
        ],
        "groups": [
          {
            "id": "group-1",
            "repeat": 7
          }
        ],
        "cycleLength": 14
      },
      "dirty": false,
      "catalog": [
        {
          "code": "N",
          "sourceCode": "N",
          "color": "#203764"
        },
        {
          "code": "C",
          "sourceCode": "C",
          "color": "#e8e2d0"
        }
      ],
      "overrides": []
    },
    "weft": {
      "applied": {
        "schemaVersion": 1,
        "cells": [
          {
            "id": "cell-R",
            "yarnCode": "R",
            "count": 14,
            "groupId": null
          }
        ],
        "groups": [],
        "cycleLength": 14
      },
      "draft": {
        "schemaVersion": 1,
        "cells": [
          {
            "id": "cell-R",
            "yarnCode": "R",
            "count": 14,
            "groupId": null
          }
        ],
        "groups": [],
        "cycleLength": 14
      },
      "dirty": false,
      "catalog": [
        {
          "code": "R",
          "sourceCode": "R",
          "color": "#b5423a"
        }
      ],
      "overrides": []
    }
  }
}
`;

  function init(openDemo) {
    const load = () => openDemo(new File([json], '菱形斜紋示範.json', { type: 'application/json' }));
    document.querySelectorAll('[data-load-demo]').forEach((button) => {
      button.addEventListener('click', load);
    });
  }

  root.Weave.demo = Object.freeze({ init });
})(window);
